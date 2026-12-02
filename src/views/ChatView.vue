<template>
  <div>
    <PageTitle
      eyebrow="LIVE CHAT"
      title="对话控制"
      description="选择形象或动作编排，连接数字人后即可用语音对话。语音识别与文字输入都会交给大模型生成回复，再由数字人播报。"
    >
      <template #actions>
        <span class="status-pill" :class="conversation.connected ? 'live' : 'draft'">
          <i />{{ conversation.connected ? '已连接' : '未连接' }}
        </span>
      </template>
    </PageTitle>

    <div class="runtime-layout">
      <!-- 主列：舞台（连接配置 + 画面 + 状态 + 字幕） -->
      <div class="runtime-main">
        <section class="panel stage-panel">
          <div class="panel-heading stage-heading">
            <div>
              <h2>数字人画面</h2>
              <p>形象选择、实时画面与会话状态</p>
            </div>
            <el-button
              v-if="!conversation.connected"
              type="primary"
              :loading="connecting"
              @click="handleConnect"
            >
              <el-icon><VideoPlay /></el-icon> 连接数字人
            </el-button>
            <el-button v-else type="danger" plain @click="handleDisconnect">
              <el-icon><VideoPause /></el-icon> 断开连接
            </el-button>
          </div>

          <div class="control-grid">
            <div class="field">
              <span class="field-label">数字人形象</span>
              <el-select
                v-model="avatarChoice"
                style="width: 100%"
                :disabled="conversation.connected"
                :loading="avatarsStore.loading || actionsStore.loading"
              >
                <el-option label="服务端默认形象" value="default" />
                <el-option-group v-if="usableAvatars.length" label="形象">
                  <el-option
                    v-for="a in usableAvatars"
                    :key="a.avatar_id"
                    :label="a.name ? `${a.name}（${a.avatar_id}）` : a.avatar_id"
                    :value="`avatar:${a.avatar_id}`"
                  />
                </el-option-group>
                <el-option-group v-if="actionsStore.actions.length" label="动作编排（可自适应切换）">
                  <el-option
                    v-for="act in actionsStore.actions"
                    :key="act.id"
                    :label="`${act.name} · ${act.multiavatar_config.length} 个可切换`"
                    :value="`action:${act.id}`"
                  />
                </el-option-group>
              </el-select>
            </div>

            <!-- <div class="field field--mute">
              <span class="field-label">
                预览声音
                <em class="field-hint">戴耳机可减少回声</em>
              </span>
              <el-switch v-model="muted" active-text="静音预览" style="height: 32px" />
            </div> -->
          </div>

          <p class="control-hint">
            当前服务：{{ settings.serviceLabel }} · 修改服务地址或形象后需要重新连接
          </p>
          <el-alert
            v-if="configDirty"
            type="warning"
            :closable="false"
            show-icon
            title="连接期间配置已变更，请断开后重新连接以生效"
          />

          <AvatarPlayer
            ref="playerRef"
            flat
            class="stage-player"
            :preview-src="previewThumbUrl"
            :preview-caption="previewCaption"
            :muted="muted"
            @connected="handlePlayerConnected"
            @disconnected="handlePlayerDisconnected"
            @datachannel="conversation.onDatachannel"
          />

          <div class="stage-meta">
            <span class="status-pill" :class="phaseClass"><i />{{ phaseLabel }}</span>
            <template v-if="conversation.connected">
              <span class="status-detail">
                Session {{ conversation.sessionId.slice(0, 12) }}…
                <template v-if="conversation.activeAvatarId"> · 当前角色 {{ conversation.activeAvatarId }}</template>
              </span>
              <span class="status-detail">对话记录 {{ conversation.messages.length }} 条</span>
            </template>
          </div>
        </section>

        <section v-if="conversation.connected" class="panel subtitle-panel">
          <div class="panel-heading">
            <div>
              <h2>实时字幕</h2>
              <p>来自数字人 DataChannel 的播报文本</p>
            </div>
          </div>
          <div class="subtitle-box">
            {{ settings.settings.showSubtitle ? conversation.liveSubtitle || '等待数字人开口…' : '字幕已关闭' }}
          </div>
        </section>
      </div>

      <!-- 侧列：语音输入 + 对话记录 -->
      <aside class="runtime-side">
        <AsrPanel />
        <ConversationLog />
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, ref, watch } from 'vue'
import { useRoute, onBeforeRouteLeave, type LocationQuery } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { VideoPause, VideoPlay } from '@element-plus/icons-vue'
import PageTitle from '@/components/layout/PageTitle.vue'
import AvatarPlayer from '@/components/chat/AvatarPlayer.vue'
import AsrPanel from '@/components/chat/AsrPanel.vue'
import ConversationLog from '@/components/chat/ConversationLog.vue'
import { useSettingsStore } from '@/stores/settings'
import { useAvatarsStore } from '@/stores/avatars'
import { useActionsStore } from '@/stores/actions'
import { useConversationStore, type SessionSnapshot } from '@/stores/conversation'
import { avatarThumbUrl } from '@/api'
import type { OfferParams } from '@/types'

const route = useRoute()
const settings = useSettingsStore()
const avatarsStore = useAvatarsStore()
const actionsStore = useActionsStore()
const conversation = useConversationStore()

const playerRef = ref<InstanceType<typeof AvatarPlayer>>()
const connecting = ref(false)
const muted = ref(false)
const avatarChoice = ref('default')
const routeModel = ref('')
const configDirty = ref(false)
let sessionKey = ''

const usableAvatars = computed(() =>
  avatarsStore.avatars.filter((a) => a.status !== 'pending' && a.status !== 'running'),
)

const selectedAction = computed(() => {
  if (!avatarChoice.value.startsWith('action:')) return null
  const id = Number(avatarChoice.value.slice('action:'.length))
  return actionsStore.actions.find((a) => a.id === id) || null
})

const selectedAvatarId = computed(() => {
  if (avatarChoice.value.startsWith('action:')) return selectedAction.value?.avatar_id || ''
  if (avatarChoice.value.startsWith('avatar:')) return avatarChoice.value.slice('avatar:'.length)
  return ''
})

const selectedModel = computed(() => {
  const fromList = avatarsStore.modelTypeOf(selectedAvatarId.value)
  return fromList || routeModel.value
})

const selectedMultiavatar = computed(() =>
  (selectedAction.value?.multiavatar_config ?? []).filter((i) => i.avatarid),
)

function buildOfferParams(): OfferParams {
  const preset: OfferParams = {}
  if (selectedAction.value) {
    preset.avatar = selectedAction.value.avatar_id
    if (selectedModel.value) preset.model = selectedModel.value
    if (selectedMultiavatar.value.length) {
      preset.multiavatar_config = JSON.stringify(selectedMultiavatar.value)
    }
  } else if (selectedAvatarId.value) {
    preset.avatar = selectedAvatarId.value
    if (selectedModel.value) preset.model = selectedModel.value
  }

  if (settings.settings.engineMode === 'cloud' && settings.settings.cloudTtsRefaudio) {
    preset.tts = settings.settings.cloudTtsType || 'doubao'
    preset.refaudio = settings.settings.cloudTtsRefaudio
  }
  return preset
}

const previewAvatarId = computed(() => selectedAvatarId.value)

const previewThumbUrl = computed(() => {
  if (!previewAvatarId.value) return ''
  const a = avatarsStore.avatars.find((x) => x.avatar_id === previewAvatarId.value)
  return a ? avatarThumbUrl(settings.serviceConfig, a) : ''
})

const previewCaption = computed(() => {
  if (selectedAction.value) return `预选动作编排 · ${selectedAction.value.name}`
  if (selectedAvatarId.value) {
    return `预选形象 · ${avatarsStore.nameOf(selectedAvatarId.value) || selectedAvatarId.value}`
  }
  return ''
})

const phaseLabel = computed(() => {
  switch (conversation.phase) {
    case 'connecting':
      return '连接中'
    case 'connected':
      return '已连接'
    case 'listening':
      return '聆听中'
    case 'thinking':
      return '思考中'
    case 'speaking':
      return '播报中'
    default:
      return '未连接'
  }
})

const phaseClass = computed(() => {
  switch (conversation.phase) {
    case 'listening':
    case 'thinking':
    case 'speaking':
      return 'live'
    case 'connected':
      return 'scheduled'
    default:
      return 'draft'
  }
})

function applyRouteQuery(q: LocationQuery) {
  const avatar = typeof q.avatar === 'string' ? q.avatar : ''
  if (!avatar) return
  routeModel.value = typeof q.model === 'string' ? q.model : ''
  const config = typeof q.multiavatar_config === 'string' ? q.multiavatar_config : ''

  if (config) {
    const hit = actionsStore.actions.find(
      (a) => JSON.stringify(a.multiavatar_config) === config,
    )
    if (hit) {
      avatarChoice.value = `action:${hit.id}`
      return
    }
  }
  if (usableAvatars.value.some((a) => a.avatar_id === avatar)) {
    avatarChoice.value = `avatar:${avatar}`
  }
}

async function handleConnect() {
  if (connecting.value || conversation.connected) return
  const cfg = settings.serviceConfig
  if (cfg.mode === 'cloud' && (!cfg.baseUrl || !cfg.token)) {
    ElMessage.warning('请先在系统配置里填写云服务地址与 Token')
    return
  }
  if (!cfg.baseUrl) {
    ElMessage.warning('请先在系统配置里填写 LiveTalking 地址')
    return
  }

  connecting.value = true
  try {
    const preset = buildOfferParams()
    sessionKey = JSON.stringify({ cfg, preset })
    const sid = await playerRef.value!.start(cfg, preset)
    conversation.onWebrtcConnected(sid, {
      config: cfg,
      sessionid: sid,
      primaryAvatarId: 'main',
      model: selectedModel.value,
      multiavatar: selectedMultiavatar.value,
      tts: preset.tts,
      refaudio: preset.refaudio,
    })
    configDirty.value = false
  } catch {
    // AvatarPlayer 已提示
  } finally {
    connecting.value = false
  }
}

function handlePlayerConnected(sid: string) {
  if (!sid || conversation.connected) return
  const preset = buildOfferParams()
  sessionKey = JSON.stringify({ cfg: settings.serviceConfig, preset })
  conversation.onWebrtcConnected(sid, {
    config: settings.serviceConfig,
    sessionid: sid,
    primaryAvatarId: 'main',
    model: selectedModel.value,
    multiavatar: selectedMultiavatar.value,
    tts: preset.tts,
    refaudio: preset.refaudio,
  })
}

function handlePlayerDisconnected() {
  conversation.onWebrtcDisconnected()
}

function handleDisconnect() {
  conversation.stopDialog()
  conversation.onWebrtcDisconnected()
  playerRef.value?.stop()
}

// 对话进行中离开页面会中断当前会话：先提示，确认后自动断开并放行
onBeforeRouteLeave(async () => {
  if (!conversation.connected) return true
  try {
    await ElMessageBox.confirm(
      '数字人对话仍在进行中，离开页面会断开当前连接。是否断开并离开？',
      '请先断开数字人',
      {
        type: 'warning',
        confirmButtonText: '断开并离开',
        cancelButtonText: '留在本页',
      },
    )
  } catch {
    // 取消或关闭弹窗：留在本页
    return false
  }
  handleDisconnect()
  return true
})

onActivated(async () => {
  await Promise.allSettled([avatarsStore.fetchAll(), actionsStore.fetchAll()])
  applyRouteQuery(route.query)
})

watch(
  () => route.query,
  (q) => applyRouteQuery(q),
)

// 连接期间配置/选择变化时提示需要重连
watch(
  () => JSON.stringify({ cfg: settings.serviceConfig, preset: buildOfferParams() }),
  (key) => {
    if (conversation.connected && sessionKey && key !== sessionKey) {
      configDirty.value = true
    }
  },
)
</script>

<style scoped>
.runtime-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(320px, 0.75fr);
  gap: 16px;
  align-items: start;
}
.runtime-main,
.runtime-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.runtime-side {
  position: sticky;
  top: 16px;
}

.stage-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.stage-heading {
  margin-bottom: 0;
}
.stage-heading > .el-button {
  flex: none;
  margin-top: 2px;
}

.control-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(180px, auto);
  gap: 12px;
  align-items: end;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.field-label {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}
.field-hint {
  font-size: 10px;
  font-style: normal;
  font-weight: 400;
  color: #99a4b4;
}
.control-hint {
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
  color: #99a4b4;
}

.stage-player {
  margin-top: 2px;
}

.stage-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-height: 22px;
  padding: 0 2px;
}
.status-detail {
  font-size: 11px;
  color: var(--muted);
}

.subtitle-panel .panel-heading {
  margin-bottom: 10px;
}
.subtitle-box {
  min-height: 44px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--slate-soft);
  font-size: 13px;
  line-height: 1.6;
  color: var(--ink);
  white-space: pre-wrap;
  word-break: break-word;
}

@media (max-width: 1180px) {
  .runtime-layout {
    grid-template-columns: 1fr;
  }
  .runtime-side {
    position: static;
  }
}

@media (max-width: 760px) {
  .stage-heading {
    flex-direction: column;
  }
  .stage-heading > .el-button {
    width: 100%;
  }
  .control-grid {
    grid-template-columns: 1fr;
  }
}
</style>
