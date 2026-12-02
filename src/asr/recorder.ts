/**
 * 麦克风采集：getUserMedia -> AudioWorklet（不可用时 ScriptProcessor）
 * 输出 16 kHz / 16-bit 单声道 PCM，约每 100 ms 一包。
 *
 * 移植自 livetalking-client 的 tencentasr/webrecorder.js，去掉全局挂载与旧 SDK 依赖。
 */

export function to16BitPCM(input: Float32Array): DataView {
  const dataLength = input.length * (16 / 8)
  const dataBuffer = new ArrayBuffer(dataLength)
  const dataView = new DataView(dataBuffer)
  let offset = 0
  for (let i = 0; i < input.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, input[i]))
    dataView.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return dataView
}

export function to16kHz(audioData: Float32Array, sampleRate = 44100): Float32Array {
  const data = new Float32Array(audioData)
  const fitCount = Math.round(data.length * (16000 / sampleRate))
  const newData = new Float32Array(fitCount)
  const springFactor = (data.length - 1) / (fitCount - 1)
  newData[0] = data[0]
  for (let i = 1; i < fitCount - 1; i++) {
    const tmp = i * springFactor
    const before = Math.floor(tmp)
    const after = Math.ceil(tmp)
    const atPoint = tmp - before
    newData[i] = data[before] + (data[after] - data[before]) * atPoint
  }
  newData[fitCount - 1] = data[data.length - 1]
  return newData
}

const audioWorkletCode = `
class MyProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super(options);
    this.audioData = [];
    this.sampleCount = 0;
    this.bitCount = 0;
    this.preTime = 0;
  }

  process(inputs) {
    if (inputs[0] && inputs[0][0]) {
      const output = ${to16kHz}(inputs[0][0], sampleRate);
      this.sampleCount += 1;
      const audioData = ${to16BitPCM}(output);
      this.bitCount += 1;
      const data = [...new Int8Array(audioData.buffer)];
      this.audioData = this.audioData.concat(data);
      if (new Date().getTime() - this.preTime > 100) {
        this.port.postMessage({
          audioData: new Int8Array(this.audioData),
          sampleCount: this.sampleCount,
          bitCount: this.bitCount
        });
        this.preTime = new Date().getTime();
        this.audioData = [];
      }
      return true;
    }
    return true;
  }
}

registerProcessor('livechat-recorder', MyProcessor);
`

type AudioContextCtor = typeof AudioContext

function getAudioContextCtor(): AudioContextCtor | null {
  const w = window as unknown as {
    AudioContext?: AudioContextCtor
    webkitAudioContext?: AudioContextCtor
  }
  return w.AudioContext || w.webkitAudioContext || null
}

export interface RecorderOptions {
  echoCancellation?: boolean
  onData: (chunk: Int8Array) => void
  onError: (err: unknown) => void
}

export class WebRecorder {
  private audioContext: AudioContext | null = null
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private workletNode: AudioWorkletNode | null = null
  private scriptNode: ScriptProcessorNode | null = null
  private buffer: number[] = []
  private lastSent = 0
  private stopped = false

  constructor(private opts: RecorderOptions) {}

  async start(): Promise<void> {
    const Ctor = getAudioContextCtor()
    if (!Ctor) {
      this.opts.onError('当前浏览器不支持 AudioContext')
      return
    }
    try {
      this.audioContext = new Ctor()
    } catch (e) {
      this.opts.onError(e)
      return
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: this.opts.echoCancellation !== false },
        video: false,
      })
    } catch (e) {
      this.opts.onError(e)
      await this.closeContext()
      return
    }

    if (this.stopped) {
      this.destroyStream()
      return
    }

    const ctx = this.audioContext!
    // 部分浏览器在无用户手势时 suspended；start 由点击触发，这里兜底一次
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume()
      } catch {
        // ignore
      }
    }

    this.source = ctx.createMediaStreamSource(this.stream)

    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await this.startWorklet(ctx)
        return
      } catch {
        // 降级到 ScriptProcessor
      }
    }
    this.startScriptProcessor(ctx)
  }

  private async startWorklet(ctx: AudioContext) {
    const blobUrl = URL.createObjectURL(
      new Blob([audioWorkletCode], { type: 'text/javascript' }),
    )
    try {
      await ctx.audioWorklet.addModule(blobUrl)
    } finally {
      URL.revokeObjectURL(blobUrl)
    }

    const node = new AudioWorkletNode(ctx, 'livechat-recorder', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
    })
    node.onprocessorerror = () => {
      this.teardownNodes()
      this.startScriptProcessor(ctx)
    }
    node.port.onmessage = (event) => {
      const data = event.data?.audioData
      if (data) this.opts.onData(data)
    }
    this.source?.connect(node)
    node.connect(ctx.destination)
    this.workletNode = node
  }

  private startScriptProcessor(ctx: AudioContext) {
    const node = ctx.createScriptProcessor(1024, 1, 1)
    node.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0)
      const pcm = to16BitPCM(to16kHz(input, ctx.sampleRate))
      this.buffer.push(...new Int8Array(pcm.buffer))
      const now = Date.now()
      if (now - this.lastSent > 100) {
        this.lastSent = now
        const chunk = new Int8Array(this.buffer)
        this.buffer = []
        this.opts.onData(chunk)
      }
    }
    this.source?.connect(node)
    node.connect(ctx.destination)
    this.scriptNode = node
  }

  /** 停止采集：停轨、断开节点、关闭 AudioContext，并释放麦克风指示灯 */
  async stop(): Promise<void> {
    this.stopped = true
    this.teardownNodes()
    this.destroyStream()
    const ctx = this.audioContext
    this.audioContext = null
    if (ctx) {
      try {
        await ctx.suspend()
      } catch {
        // ignore
      }
      try {
        await ctx.close()
      } catch {
        // ignore
      }
    }
    this.buffer = []
  }

  private teardownNodes() {
    try {
      this.workletNode?.port.close()
    } catch {
      // ignore
    }
    this.workletNode?.disconnect()
    this.workletNode = null
    this.scriptNode?.disconnect()
    this.scriptNode = null
    this.source?.disconnect()
    this.source = null
  }

  private destroyStream() {
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
  }

  private async closeContext() {
    const ctx = this.audioContext
    this.audioContext = null
    if (ctx) {
      try {
        await ctx.close()
      } catch {
        // ignore
      }
    }
  }
}
