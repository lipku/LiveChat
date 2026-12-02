<template>
  <div>
    <PageTitle
      eyebrow="SYSTEM"
      title="系统配置"
      description="配置数字人服务（本地 LiveTalking 或云服务）、大模型、语音识别与对话参数。配置保存在本机浏览器，保存后即时生效。"
    >
      <template #actions>
        <el-button @click="handleReset">恢复默认</el-button>
        <el-button type="primary" :loading="saving" @click="handleSave">保存配置</el-button>
      </template>
    </PageTitle>

    <!-- 服务连接 -->
    <el-card style="margin-bottom: 14px">
      <template #header>
        <span><el-icon><Connection /></el-icon> 服务连接</span>
        <el-button
          v-if="form.engineMode === 'cloud'"
          size="small"
          style="float: right"
          :loading="testingCloud"
          @click="handleTestCloud"
        >
          测试连接
        </el-button>
      </template>
      <el-form :model="form" label-width="170px" style="max-width: 640px">
        <el-form-item label="数字人服务">
          <el-radio-group v-model="form.engineMode">
            <el-radio value="local">本地 LiveTalking</el-radio>
            <el-radio value="cloud">云服务</el-radio>
          </el-radio-group>
        </el-form-item>

        <template v-if="form.engineMode === 'local'">
          <el-form-item label="LiveTalking URL">
            <el-input v-model="form.localBaseUrl" placeholder="http://127.0.0.1:8010" />
            <div class="form-hint">浏览器将直连该地址（需引擎开启 CORS），使用 WebRTC 输出。</div>
          </el-form-item>
        </template>

        <template v-else>
          <el-form-item label="云服务 API 地址">
            <el-input v-model="form.cloudBaseUrl" :placeholder="DEFAULT_CLOUD_BASE" />
            <div class="form-hint">
              接口路径直接拼接在其后，例如
              {{ (form.cloudBaseUrl || DEFAULT_CLOUD_BASE).replace(/\/+$/, '') }}/stream/offer
            </div>
          </el-form-item>
          <el-form-item label="Token">
            <el-input v-model="form.cloudToken" type="password" show-password placeholder="云平台申请的 x-token" />
            <div class="form-hint">
              还没有 Token？打开
              <el-link type="primary" :href="cloudConsoleUrl" target="_blank" rel="noopener">
                {{ cloudConsoleUrl }}
              </el-link>
              ，登录后在「数字人 → 我的 API Token」创建并复制到这里。
            </div>
          </el-form-item>
          <el-form-item label="豆包音色">
            <el-select v-model="form.cloudTtsRefaudio" filterable allow-create clearable style="width: 100%" placeholder="服务端默认音色">
              <el-option label="服务端默认音色" value="" />
              <el-option-group v-for="g in DOUBAO_VOICE_GROUPS" :key="g.label" :label="g.label">
                <el-option v-for="v in g.options" :key="v.value" :label="v.label" :value="v.value" />
              </el-option-group>
            </el-select>
            <div class="form-hint">选择后会在 offer 中附带 tts=doubao 与对应音色 ID。</div>
          </el-form-item>
          <el-alert
            v-if="cloudTestResult"
            :type="cloudTestResult.ok ? 'success' : 'error'"
            :title="cloudTestResult.message"
            :closable="false"
            show-icon
          />
        </template>
      </el-form>
    </el-card>

    <!-- LLM -->
    <el-card style="margin-bottom: 14px">
      <template #header>
        <span><el-icon><Cpu /></el-icon> 大模型配置</span>
        <el-button size="small" style="float: right" :loading="testingLLM" @click="handleTestLLM">
          测试连接
        </el-button>
      </template>
      <el-form :model="form" label-width="170px" style="max-width: 640px">
        <el-form-item label="供应商">
          <el-select v-model="form.llmProvider" style="width: 100%" @change="applyProvider">
            <el-option v-for="p in PROVIDERS" :key="p.value" :label="p.label" :value="p.value" />
          </el-select>
          <div v-if="currentProvider?.apiKeyUrl" class="form-hint">
            还没有 API Key？
            <el-link type="primary" :href="currentProvider.apiKeyUrl" target="_blank" rel="noopener">
              注册 / 获取 API Key
            </el-link>
          </div>
        </el-form-item>
        <el-form-item label="API Key">
          <el-input v-model="form.llmApiKey" type="password" show-password placeholder="sk-..." />
        </el-form-item>
        <el-form-item label="Base URL">
          <el-input v-model="form.llmBaseUrl" placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1" />
        </el-form-item>
        <el-form-item label="Model">
          <div class="model-row">
            <el-select
              v-model="form.llmModel"
              filterable
              allow-create
              default-first-option
              clearable
              placeholder="点「获取」拉取模型，或手动输入"
              style="flex: 1"
            >
              <el-option v-for="m in modelOptions" :key="m" :label="m" :value="m" />
            </el-select>
            <el-button :loading="fetchingModels" @click="handleFetchModels">获取</el-button>
          </div>
          <div class="form-hint">
            模型列表来自供应商的 /models 接口；部分供应商不允许浏览器跨域，可直接手动输入。
          </div>
        </el-form-item>
        <el-form-item label="Temperature">
          <el-slider v-model="form.llmTemperature" :min="0" :max="2" :step="0.1" style="width: 100%" />
        </el-form-item>
        <el-form-item label="Max Tokens">
          <el-input-number v-model="form.llmMaxTokens" :min="32" :max="4096" :step="32" />
        </el-form-item>
      </el-form>
      <el-alert
        v-if="llmTestResult"
        :type="llmTestResult.ok ? 'success' : 'error'"
        :title="llmTestResult.message"
        :closable="false"
        show-icon
      />
      <div v-else class="form-hint">测试使用表单当前填写的内容，无需先保存。</div>
    </el-card>

    <!-- ASR -->
    <el-card style="margin-bottom: 14px">
      <template #header>
        <span><el-icon><Microphone /></el-icon> 语音识别（ASR）</span>
        <el-button size="small" style="float: right" :loading="testingAsr" @click="handleTestAsr">
          测试连接
        </el-button>
      </template>
      <el-form :model="form" label-width="170px" style="max-width: 680px">
        <el-form-item label="识别引擎">
          <el-radio-group v-model="form.asrEngine">
            <el-radio value="funasr">FunASR</el-radio>
            <el-radio value="tencent">腾讯云</el-radio>
            <el-radio value="aliyun">阿里云</el-radio>
          </el-radio-group>
        </el-form-item>

        <template v-if="form.asrEngine === 'funasr'">
          <el-form-item label="服务地址">
            <div class="inline-row">
              <el-input v-model="form.funasrHost" placeholder="localhost" style="flex: 1" />
              <el-input-number v-model="form.funasrPort" :min="1" :max="65535" controls-position="right" style="width: 130px" />
            </div>
            <div class="form-hint">需先自行启动 FunASR websocket 服务（默认 10095 端口）。</div>
          </el-form-item>
          <el-form-item label="识别模式">
            <el-select v-model="form.funasrMode" style="width: 220px">
              <el-option label="2pass（推荐）" value="2pass" />
              <el-option label="在线模式" value="online" />
              <el-option label="离线模式" value="offline" />
            </el-select>
          </el-form-item>
          <el-form-item label="热词">
            <el-input v-model="form.funasrHotwords" placeholder="可选，多个热词用空格分隔" />
          </el-form-item>
          <el-form-item label="启用 SSL">
            <el-switch v-model="form.funasrSsl" />
            <span class="switch-hint">FunASR 使用 wss 时开启</span>
          </el-form-item>
        </template>

        <template v-else-if="form.asrEngine === 'tencent'">
          <el-form-item label="AppID">
            <el-input v-model="form.tencentAppId" placeholder="腾讯云语音识别 AppID" />
          </el-form-item>
          <el-form-item label="SecretID">
            <el-input v-model="form.tencentSecretId" placeholder="SecretID" />
          </el-form-item>
          <el-form-item label="SecretKey">
            <el-input v-model="form.tencentSecretKey" type="password" show-password placeholder="SecretKey" />
          </el-form-item>
          <el-form-item label="引擎模型">
            <el-select v-model="form.tencentEngineModel" style="width: 220px">
              <el-option label="16k_zh（中文）" value="16k_zh" />
              <el-option label="16k_zh_large（大模型）" value="16k_zh_large" />
            </el-select>
            <div class="form-hint">密钥仅保存在本机浏览器。</div>
          </el-form-item>
        </template>

        <template v-else>
          <el-form-item label="DashScope API Key">
            <el-input v-model="form.aliyunApiKey" type="password" show-password placeholder="sk-..." />
          </el-form-item>
          <el-form-item label="Workspace ID">
            <el-input v-model="form.aliyunWorkspaceId" placeholder="可选，业务空间 ID" />
          </el-form-item>
          <el-form-item label="模型">
            <el-input v-model="form.aliyunModel" placeholder="fun-asr-realtime" />
          </el-form-item>
        </template>

        <el-form-item label="唤醒词">
          <el-input v-model="form.wakeWord" placeholder="你好" style="width: 220px" />
          <div class="form-hint">数字人播报时说出唤醒词可打断；留空表示不启用唤醒词。</div>
        </el-form-item>
        <el-form-item label="自动打断">
          <el-switch v-model="form.interruptOnSpeech" />
          <span class="switch-hint">数字人说话时检测到新语句是否自动打断</span>
        </el-form-item>
      </el-form>
      <el-alert
        v-if="asrTestResult"
        :type="asrTestResult.ok ? 'success' : 'error'"
        :title="asrTestResult.message"
        :closable="false"
        show-icon
      />
      <div v-else class="form-hint">
        测试只校验识别服务地址 / 密钥是否可用（不录音、不申请麦克风），使用表单当前填写的内容，无需先保存。
      </div>
    </el-card>

    <!-- 对话 -->
    <el-card style="margin-bottom: 14px">
      <template #header>
        <span><el-icon><ChatDotRound /></el-icon> 对话参数</span>
      </template>
      <el-form :model="form" label-width="170px" style="max-width: 680px">
        <el-form-item label="人设提示词">
          <el-input
            v-model="form.systemPrompt"
            type="textarea"
            :rows="6"
            resize="none"
            placeholder="描述数字人的身份、语气与回答风格"
          />
          <div class="form-hint">
            选择「动作编排」且包含多个可切换角色时，系统会自动追加角色列表与 AVATAR 路由规则。
          </div>
        </el-form-item>
        <el-form-item label="记忆轮数">
          <el-input-number v-model="form.memoryWindow" :min="1" :max="20" />
          <span class="switch-hint">发送给大模型的历史对话轮数</span>
        </el-form-item>
        <el-form-item label="显示字幕">
          <el-switch v-model="form.showSubtitle" />
        </el-form-item>
      </el-form>
    </el-card>

    <div class="save-row">
      <el-button @click="handleReset">恢复默认</el-button>
      <el-button type="primary" :loading="saving" @click="handleSave">保存配置</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import {
  ChatDotRound,
  Connection,
  Cpu,
  Microphone,
} from '@element-plus/icons-vue'
import PageTitle from '@/components/layout/PageTitle.vue'
import { useSettingsStore, defaultSettings } from '@/stores/settings'
import { PROVIDERS } from '@/constants/providers'
import { DOUBAO_VOICE_GROUPS } from '@/constants/doubaoVoices'
import { testCloudConnection } from '@/api/cloud'
import { listModels, testChat } from '@/llm/client'
import { asrConfigFromSettings, testAsrConnection } from '@/asr'
import type { LiveChatSettings } from '@/types'

const settings = useSettingsStore()

const saving = ref(false)
const testingCloud = ref(false)
const testingLLM = ref(false)
const testingAsr = ref(false)
const fetchingModels = ref(false)
const cloudTestResult = ref<{ ok: boolean; message: string } | null>(null)
const llmTestResult = ref<{ ok: boolean; message: string } | null>(null)
const asrTestResult = ref<{ ok: boolean; message: string } | null>(null)
const modelOptions = ref<string[]>([])

const form = reactive<LiveChatSettings>(clone(settings.settings))

/** 云平台默认 API 地址（控制台页面 URL 由它推导） */
const DEFAULT_CLOUD_BASE = 'https://www.livetalking.top/api'

/** 云平台控制台地址：取 API 地址的源站，供「我的 API Token」入口使用 */
const cloudConsoleUrl = computed(() => {
  try {
    return new URL(form.cloudBaseUrl || DEFAULT_CLOUD_BASE).origin
  } catch {
    return new URL(DEFAULT_CLOUD_BASE).origin
  }
})

function clone(value: LiveChatSettings): LiveChatSettings {
  return JSON.parse(JSON.stringify(value)) as LiveChatSettings
}

function reloadForm() {
  Object.assign(form, clone(settings.settings))
}

onActivated(reloadForm)

const currentProvider = computed(() =>
  PROVIDERS.find((p) => p.value === form.llmProvider),
)

// 手动改 Base URL 时回显供应商
watch(
  () => form.llmBaseUrl,
  (url) => {
    const detected = PROVIDERS.find((p) => {
      if (p.value === 'custom' || !p.baseUrl) return false
      try {
        return url.includes(new URL(p.baseUrl).host)
      } catch {
        return false
      }
    })
    if (detected) form.llmProvider = detected.value
  },
)

function applyProvider(value: string | number | boolean | undefined) {
  const preset = PROVIDERS.find((p) => p.value === value)
  if (!preset || preset.value === 'custom') return
  form.llmBaseUrl = preset.baseUrl
  form.llmModel = preset.defaultLlmModel || ''
  modelOptions.value = []
}

function handleSave() {
  saving.value = true
  try {
    settings.apply({ ...form })
    ElMessage.success('配置已保存')
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

function handleReset() {
  Object.assign(form, defaultSettings())
  modelOptions.value = []
  ElMessage.info('已恢复默认值，点击「保存配置」生效')
}

async function handleTestCloud() {
  testingCloud.value = true
  cloudTestResult.value = null
  try {
    cloudTestResult.value = await testCloudConnection({
      baseUrl: form.cloudBaseUrl,
      token: form.cloudToken,
    })
  } finally {
    testingCloud.value = false
  }
}

async function handleTestLLM() {
  testingLLM.value = true
  llmTestResult.value = null
  try {
    llmTestResult.value = await testChat({
      baseUrl: form.llmBaseUrl,
      apiKey: form.llmApiKey,
      model: form.llmModel,
    })
  } finally {
    testingLLM.value = false
  }
}

async function handleTestAsr() {
  testingAsr.value = true
  asrTestResult.value = null
  try {
    asrTestResult.value = await testAsrConnection(asrConfigFromSettings(form))
  } finally {
    testingAsr.value = false
  }
}

async function handleFetchModels() {
  fetchingModels.value = true
  try {
    modelOptions.value = await listModels({
      baseUrl: form.llmBaseUrl,
      apiKey: form.llmApiKey,
    })
    if (!modelOptions.value.length) {
      ElMessage.warning('未获取到模型，可直接手动输入模型名')
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '获取模型失败')
  } finally {
    fetchingModels.value = false
  }
}
</script>

<style scoped>
.form-hint {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.6;
  color: #99a4b4;
}
.model-row {
  display: flex;
  gap: 8px;
  width: 100%;
}
.inline-row {
  display: flex;
  gap: 8px;
  width: 100%;
}
.switch-hint {
  margin-left: 12px;
  font-size: 11px;
  color: #99a4b4;
}
.save-row {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 6px 0 20px;
}
</style>
