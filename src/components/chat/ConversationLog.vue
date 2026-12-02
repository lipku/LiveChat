<template>
  <section class="panel conversation-log">
    <div class="panel-heading">
      <div>
        <h2>对话记录</h2>
        <p>语音识别与数字人应答</p>
      </div>
      <el-button
        v-if="conversation.messages.length"
        size="small"
        text
        @click="conversation.clearMessages()"
      >
        清空
      </el-button>
    </div>

    <div ref="scrollRef" class="log-body">
      <el-empty
        v-if="conversation.messages.length === 0"
        description="开始对话后，这里会显示用户与数字人的消息"
        :image-size="60"
      />
      <div
        v-for="m in conversation.messages"
        :key="m.id"
        class="log-item"
        :class="`log-item--${m.role}`"
      >
        <div class="log-meta">
          <span class="log-role">{{ m.role === 'user' ? '你' : '数字人' }}</span>
          <code v-if="m.role === 'assistant' && m.avatarid" class="log-avatar">{{ m.avatarid }}</code>
        </div>
        <div class="log-text">{{ m.text }}</div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { nextTick, ref, watch, onMounted } from 'vue'
import { useConversationStore } from '@/stores/conversation'

const conversation = useConversationStore()
const scrollRef = ref<HTMLElement>()

function scrollToBottom() {
  nextTick(() => {
    const el = scrollRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

watch(() => conversation.messages.length, scrollToBottom)
onMounted(scrollToBottom)
</script>

<style scoped>
.conversation-log {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.log-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 0 0;
  overflow-y: auto;
  max-height: 380px;
  min-height: 160px;
}
.log-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 92%;
}
.log-item--user {
  align-self: flex-end;
  align-items: flex-end;
}
.log-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  color: var(--muted);
}
.log-avatar {
  font-size: 9px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--blue-soft);
  color: var(--blue-ink);
}
.log-text {
  padding: 8px 11px;
  border-radius: var(--radius-md);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  background: var(--slate-soft);
  color: var(--ink);
}
.log-item--user .log-text {
  background: var(--blue-soft);
  color: var(--blue-ink);
}
</style>
