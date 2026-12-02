<template>
  <section class="panel asr-panel">
    <div class="panel-heading">
      <div>
        <h2>语音输入</h2>
        <p>{{ engineLabel }} · 实时识别</p>
      </div>
      <span class="status-pill" :class="conversation.micOn ? 'live' : 'draft'">
        <i />{{ conversation.micOn ? '识别中' : '未开启' }}
      </span>
    </div>

    <div class="asr-actions">
      <el-button
        v-if="!conversation.micOn"
        type="primary"
        :disabled="!conversation.connected"
        @click="conversation.startListening()"
      >
        <el-icon><Microphone /></el-icon> 开始对话
      </el-button>
      <el-button v-else type="danger" plain @click="conversation.stopListening()">
        <el-icon><VideoPause /></el-icon> 结束对话
      </el-button>
      <el-button :disabled="!conversation.connected" @click="conversation.interruptActive()">
        <el-icon><MuteNotification /></el-icon> 打断
      </el-button>
      <el-tag v-if="!conversation.connected" size="small" type="info">请先连接数字人</el-tag>
    </div>

    <div class="interim-box">
      <div class="interim-box__header">
        识别结果
        <span v-if="wakeWord" class="interim-hint">唤醒词：{{ wakeWord }}</span>
      </div>
      <div class="interim-box__content">
        {{ conversation.interimText || (conversation.micOn ? '等待语音输入…' : '点击「开始对话」后说话') }}
      </div>
    </div>

    <div class="text-fallback">
      <el-input
        v-model="text"
        placeholder="也可以直接输入文字，回车发送"
        :disabled="!conversation.connected"
        @keydown.enter="onEnter"
        @compositionstart="composing = true"
        @compositionend="composing = false"
      >
        <template #append>
          <el-button :disabled="!text.trim() || !conversation.connected" @click="send">
            发送
          </el-button>
        </template>
      </el-input>
    </div>

    <p class="asr-footnote">
      当前引擎：{{ engineLabel }}；可在「系统配置 → ASR」中切换。
      <template v-if="wakeWord">唤醒词「{{ wakeWord }}」只用于语音，文字输入直接发送。</template>
      <template v-if="settings.settings.interruptOnSpeech">数字人说话时，检测到新语句会自动打断。</template>
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Microphone, MuteNotification, VideoPause } from '@element-plus/icons-vue'
import { useConversationStore } from '@/stores/conversation'
import { useSettingsStore } from '@/stores/settings'

const conversation = useConversationStore()
const settings = useSettingsStore()
const text = ref('')
/** 中文输入法组词中，回车用于选词而不是发送 */
const composing = ref(false)

const engineLabel = computed(() => {
  switch (settings.settings.asrEngine) {
    case 'tencent':
      return '腾讯云实时识别'
    case 'aliyun':
      return '阿里云 Fun-ASR'
    case 'funasr':
    default:
      return 'FunASR'
  }
})

const wakeWord = computed(() => settings.settings.wakeWord.trim())

async function send() {
  const value = text.value.trim()
  if (!value) return
  text.value = ''
  await conversation.sendText(value)
}

/** 中文输入法用回车确认候选词时不要误发 */
function onEnter(e: KeyboardEvent) {
  if (e.isComposing || composing.value) return
  void send()
}
</script>

<style scoped>
.asr-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.asr-panel .panel-heading {
  margin-bottom: 0;
}
.asr-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.interim-box {
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.interim-box__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: var(--muted);
  background: #fafbfd;
  border-bottom: 1px solid var(--line);
}
.interim-hint {
  font-weight: 400;
  color: #99a4b4;
}
.interim-box__content {
  min-height: 58px;
  padding: 12px;
  font-size: 13px;
  line-height: 1.65;
  color: #55617a;
  white-space: pre-wrap;
  word-break: break-word;
}
.asr-footnote {
  margin: 0;
  font-size: 10px;
  line-height: 1.6;
  color: #99a4b4;
}
</style>
