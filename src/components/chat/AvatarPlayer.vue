<template>
  <el-card
    class="avatar-player"
    :class="{ 'is-flat': flat }"
    :shadow="flat ? 'never' : 'always'"
    :body-style="{ padding: '0' }"
  >
    <div class="avatar-player__stage" :class="{ 'is-live': connected }">
      <audio ref="audioElement" autoplay :muted="muted" />
      <video ref="videoElement" v-show="connected" autoplay playsinline :muted="muted" />
      <template v-if="!connected">
        <img
          v-if="showThumb"
          class="avatar-player__thumb"
          :src="previewSrc"
          :alt="previewCaption"
          @error="thumbFailed = true"
        />
        <div class="avatar-player__placeholder" :class="{ 'is-overlay': showThumb }">
          <el-icon :size="30"><VideoCamera /></el-icon>
          <b>{{ starting ? '正在连接数字人…' : '数字人对话预览区' }}</b>
          <span>{{ starting ? '正在与 LiveTalking 建立 WebRTC 连接' : '连接后在此查看数字人实时画面' }}</span>
        </div>
        <p v-if="showThumb" class="avatar-player__caption">
          {{ starting ? '正在连接数字人…' : previewCaption }}
        </p>
      </template>
    </div>
    <div v-if="!flat" class="avatar-player__footer">
      <el-tag :type="connected ? 'success' : 'info'" size="small">
        {{ connected ? '已连接' : '未连接' }}
      </el-tag>
      <el-tag v-if="connected" :type="speaking ? 'warning' : 'info'" size="small">
        {{ speaking ? '说话中' : '待机' }}
      </el-tag>
      <div class="avatar-player__tools">
        <span v-if="sessionId" class="avatar-player__sid">
          Session: {{ sessionId.slice(0, 12) }}...
        </span>
      </div>
    </div>
  </el-card>
</template>

<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { VideoCamera } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { postOffer, type LtServiceConfig } from '@/api'
import type { DataChannelEvent, OfferParams } from '@/types'

const props = withDefaults(
  defineProps<{
    previewSrc?: string
    previewCaption?: string
    /** 本地静音预览（不影响服务端） */
    muted?: boolean
    /** 嵌入页面面板时去掉卡片外框与底部状态栏 */
    flat?: boolean
  }>(),
  { previewSrc: '', previewCaption: '', muted: false, flat: false },
)

const emit = defineEmits<{
  (e: 'connected', sessionId: string): void
  (e: 'disconnected'): void
  (e: 'datachannel', event: DataChannelEvent): void
  (e: 'speaking', value: boolean): void
}>()

const videoElement = ref<HTMLVideoElement>()
const audioElement = ref<HTMLAudioElement>()

const connected = ref(false)
const starting = ref(false)
const speaking = ref(false)
const sessionId = ref('')

const thumbFailed = ref(false)
const showThumb = computed(() => !!props.previewSrc && !thumbFailed.value)

watch(
  () => props.previewSrc,
  () => {
    thumbFailed.value = false
  },
)

let pc: RTCPeerConnection | null = null
let dc: RTCDataChannel | null = null

const ICE_SERVERS: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.miwifi.com:3478',
      'stun:stun.chat.bilibili.com:3478',
      'stun:stun.hitv.com:3478',
    ],
  },
]

function setSpeaking(value: boolean) {
  if (speaking.value === value) return
  speaking.value = value
  emit('speaking', value)
}

function handleDataChannelMessage(evt: MessageEvent) {
  let data: DataChannelEvent
  try {
    data = JSON.parse(evt.data)
  } catch {
    return
  }
  if (data.status === 'start') setSpeaking(true)
  else if (data.status === 'end') setSpeaking(false)
  emit('datachannel', data)
}

function waitIceGathering(peer: RTCPeerConnection, timeoutMs = 8000): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = () => {
      peer.removeEventListener('icegatheringstatechange', check)
      if (timer) clearTimeout(timer)
      resolve()
    }
    const check = () => {
      if (peer.iceGatheringState === 'complete') finish()
    }
    peer.addEventListener('icegatheringstatechange', check)
    timer = setTimeout(finish, timeoutMs)
  })
}

async function negotiate(peer: RTCPeerConnection, config: LtServiceConfig, params?: OfferParams) {
  peer.addTransceiver('video', { direction: 'recvonly' })
  peer.addTransceiver('audio', { direction: 'recvonly' })

  const offer = await peer.createOffer()
  await peer.setLocalDescription(offer)
  await waitIceGathering(peer)

  const local = peer.localDescription!
  const res = await postOffer(config, { sdp: local.sdp, type: local.type, ...params })

  sessionId.value = res.sessionid
  await peer.setRemoteDescription({ sdp: res.sdp, type: res.type } as RTCSessionDescriptionInit)
}

/** 建立 WebRTC 连接，返回 sessionid */
async function start(config: LtServiceConfig, params?: OfferParams): Promise<string> {
  if (pc) stop()

  starting.value = true
  try {
    const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    pc = peer

    peer.addEventListener('connectionstatechange', () => {
      const state = peer.connectionState
      if (state === 'connected') {
        connected.value = true
        emit('connected', sessionId.value)
      } else if (['disconnected', 'failed', 'closed'].includes(state)) {
        connected.value = false
        setSpeaking(false)
        emit('disconnected')
      }
    })

    peer.addEventListener('track', (evt) => {
      if (evt.track.kind === 'video' && videoElement.value) {
        videoElement.value.srcObject = evt.streams[0]
      } else if (evt.track.kind === 'audio' && audioElement.value) {
        audioElement.value.srcObject = evt.streams[0]
      }
    })

    const channel = peer.createDataChannel('chat')
    dc = channel
    channel.addEventListener('message', handleDataChannelMessage)

    await negotiate(peer, config, params)
    // 有些引擎 connectionState 变化较慢，这里兜底把 sessionid 交给上层
    emit('connected', sessionId.value)
    return sessionId.value
  } catch (err: any) {
    ElMessage.error(err.message || '连接数字人失败')
    stop()
    throw err
  } finally {
    starting.value = false
  }
}

function stop() {
  dc?.close()
  dc = null

  const peer = pc
  pc = null
  setTimeout(() => peer?.close(), 300)

  connected.value = false
  setSpeaking(false)
  sessionId.value = ''
  emit('disconnected')
}

onUnmounted(() => {
  stop()
})

defineExpose({ start, stop, connected, speaking, sessionId })
</script>

<style scoped>
.avatar-player {
  overflow: hidden;
}
.avatar-player.is-flat {
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
}

.avatar-player__stage {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background-color: var(--stage);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.avatar-player__stage:not(.is-live) {
  background-image: linear-gradient(rgba(255, 255, 255, 0.035) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.035) 1px, transparent 1px);
  background-size: 34px 34px;
}

.avatar-player__stage video {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.avatar-player__thumb {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  z-index: 0;
}

.avatar-player__caption {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  margin: 0;
  padding: 26px 14px 10px;
  background: linear-gradient(transparent, rgba(8, 13, 26, 0.86));
  color: #e8edf7;
  font-size: 11px;
  text-align: center;
  z-index: 1;
}

.avatar-player__placeholder {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 26px;
  border-radius: var(--radius-lg);
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
  color: #93a0bb;
  font-size: 12px;
  text-align: center;
}
.avatar-player__placeholder b {
  color: #e6ebf5;
  font-size: 13px;
  font-weight: 600;
}
.avatar-player__placeholder span {
  font-size: 11px;
  max-width: 300px;
  line-height: 1.6;
}

.avatar-player__placeholder.is-overlay {
  background: rgba(8, 13, 26, 0.58);
  border-color: rgba(255, 255, 255, 0.16);
  backdrop-filter: blur(3px);
}

.avatar-player__footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--line);
  background: var(--surface);
}

.avatar-player__tools {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.avatar-player__sid {
  font-size: 11px;
  color: var(--muted);
}
</style>
