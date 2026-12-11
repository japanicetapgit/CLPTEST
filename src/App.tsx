import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import { COLOR_BITS, COLOR_LABELS, detectDominantColor, type DetectedColor } from './lib/colorDetector'
import { DEVICE_CODE, supabase, supabaseConfigured } from './lib/supabase'

type MemoryState = [boolean, boolean, boolean, boolean, boolean]
type PlcStateRow = { m0_0: boolean; m0_1: boolean; m0_2: boolean; m0_3: boolean; m0_4: boolean; plc_connected: boolean }

const colorClass: Record<DetectedColor, string> = { NENHUMA: 'neutral', VERMELHO: 'red', LARANJA: 'orange', AMARELO: 'yellow', VERDE: 'green', AZUL: 'blue' }

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const deviceIdRef = useRef<string | null>(null)
  const detectedRef = useRef<DetectedColor>('NENHUMA')
  const holdStartedRef = useRef<number | null>(null)
  const lastSentRef = useRef<string | null>(null)
  const [cameraOn, setCameraOn] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [detected, setDetected] = useState<DetectedColor>('NENHUMA')
  const [confidence, setConfidence] = useState(0)
  const [progress, setProgress] = useState(0)
  const [memory, setMemory] = useState<MemoryState>([false, false, false, false, false])
  const [plcOnline, setPlcOnline] = useState(false)
  const [message, setMessage] = useState(supabaseConfigured ? 'Pronto para iniciar a câmera.' : 'Configure as variáveis VITE do Supabase para sincronizar.')
  const [busy, setBusy] = useState(false)

  const sendCommand = useCallback(async (color: DetectedColor) => {
    if (!supabase || !deviceIdRef.current || busy || color === 'NENHUMA') return
    setBusy(true)
    const { error } = await supabase.from('commands').insert({
      device_id: deviceIdRef.current,
      command_type: 'SET_COLOR',
      color,
      bit_index: COLOR_BITS[color as Exclude<DetectedColor, 'NENHUMA'>],
    })
    setBusy(false)
    setMessage(error ? `Falha ao enviar: ${error.message}` : `${COLOR_LABELS[color]} enviado ao agente local.`)
  }, [busy])

  const sendReset = useCallback(async () => {
    if (!supabase || !deviceIdRef.current || busy) return
    setBusy(true)
    const { error } = await supabase.from('commands').insert({
      device_id: deviceIdRef.current,
      command_type: 'RESET_ALL',
      color: 'BRANCO',
      bit_index: null,
    })
    setBusy(false)
    setMessage(error ? `Falha ao enviar reset: ${error.message}` : 'Reset geral enviado ao agente local.')
  }, [busy])

  useEffect(() => {
    let active = true
    async function loadDevice() {
      if (!supabase) return
      const { data, error } = await supabase.from('devices').select('id').eq('code', DEVICE_CODE).single()
      if (!active) return
      if (error) setMessage(`Dispositivo não encontrado: ${error.message}`)
      else deviceIdRef.current = data.id
    }
    void loadDevice()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!supabase) return
    const client = supabase
    let timer: number | undefined
    const loadState = async () => {
      if (!deviceIdRef.current) return
      const { data } = await client.from('plc_state').select('m0_0,m0_1,m0_2,m0_3,m0_4,plc_connected').eq('device_id', deviceIdRef.current).single()
      if (data) {
        const row = data as PlcStateRow
        setMemory([row.m0_0, row.m0_1, row.m0_2, row.m0_3, row.m0_4])
        setPlcOnline(row.plc_connected)
      }
    }
    void loadState()
    timer = window.setInterval(loadState, 1000)
    return () => { if (timer) window.clearInterval(timer) }
  }, [])

  useEffect(() => {
    let animation = 0
    const analyze = () => {
      const video = videoRef.current
      const canvas = canvasRef.current
      const stage = stageRef.current
      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        const displayWidth = stage?.clientWidth || video.clientWidth || 320
        const displayHeight = stage?.clientHeight || video.clientHeight || 200
        canvas.width = displayWidth
        canvas.height = displayHeight
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (ctx) {
          const sourceRatio = video.videoWidth / video.videoHeight
          const displayRatio = displayWidth / displayHeight
          let sourceX = 0
          let sourceY = 0
          let sourceWidth = video.videoWidth
          let sourceHeight = video.videoHeight

          if (sourceRatio > displayRatio) {
            sourceWidth = video.videoHeight * displayRatio
            sourceX = (video.videoWidth - sourceWidth) / 2
          } else {
            sourceHeight = video.videoWidth / displayRatio
            sourceY = (video.videoHeight - sourceHeight) / 2
          }

          ctx.drawImage(video, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, displayWidth, displayHeight)
          const result = detectDominantColor(ctx, displayWidth, displayHeight)
          const now = performance.now()
          if (result.color !== detectedRef.current) {
            detectedRef.current = result.color
            holdStartedRef.current = result.color === 'NENHUMA' ? null : now
            lastSentRef.current = null
            setDetected(result.color)
          }
          setConfidence(result.confidence)
          const started = holdStartedRef.current
          const required = 1000
          const elapsed = started ? now - started : 0
          setProgress(result.color === 'NENHUMA' ? 0 : Math.min(1, elapsed / required))
          if (result.color !== 'NENHUMA' && elapsed >= required && lastSentRef.current !== result.color) {
            lastSentRef.current = result.color
            void sendCommand(result.color)
          }
        }
      }
      animation = requestAnimationFrame(analyze)
    }
    animation = requestAnimationFrame(analyze)
    return () => cancelAnimationFrame(animation)
  }, [sendCommand])

  async function startCamera() {
    try {
      setCameraError('')
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      streamRef.current = stream
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play() }
      setCameraOn(true)
      setMessage('Câmera ativa. Posicione a cor dentro da mira.')
    } catch (error) { setCameraError(error instanceof Error ? error.message : 'Não foi possível acessar a câmera.') }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setCameraOn(false)
    setMessage('Câmera pausada.')
  }

  return <main className="app-shell">
    <header className="topbar"><div><span className="eyebrow">CLPTEST / CONTROLE REMOTO</span><h1>Scanner de comandos</h1></div><div className={`connection-pill ${plcOnline ? 'online' : ''}`}><span />{plcOnline ? 'Agente conectado' : 'Agente offline'}</div></header>
    <section className="hero-grid">
      <div className="camera-card"><div ref={stageRef} className="camera-stage"><video ref={videoRef} muted playsInline className={cameraOn ? 'visible' : ''} /><canvas ref={canvasRef} className={cameraOn ? 'camera-canvas' : 'hidden-canvas'} />{!cameraOn && <div className="camera-placeholder"><div className="camera-icon">◎</div><strong>Câmera não iniciada</strong><span>Use a câmera traseira do celular para identificar uma cor.</span></div>}<div className="reticle"><i /><i /><i /><i /><span /></div><div className="stage-label">CENTRO 16X16 · ROI 80X80</div></div><div className="camera-actions"><button className="primary" onClick={cameraOn ? stopCamera : startCamera}>{cameraOn ? 'Pausar câmera' : 'Ativar câmera'}</button><div className={`detected-chip ${colorClass[detected]}`}><span />{COLOR_LABELS[detected]}</div><button className="reset-button" onClick={sendReset} disabled={busy}>Reset M</button></div>{cameraError && <p className="error-text">{cameraError}</p>}<div className="progress-box"><div className="progress-header"><span>Confirmação do comando</span><strong>1,0 s</strong></div><div className="progress-track"><div className={`progress-fill ${colorClass[detected]}`} style={{ width: `${progress * 100}%` }} /></div><div className="progress-footer"><span>Segure uma cor válida para acionar</span><span>{Math.round(confidence * 100)}% do centro</span></div></div></div>
      <aside className="status-card"><div className="card-heading"><div><span className="eyebrow">ESTADO DO CONTROLADOR</span><h2>Memórias do CLP</h2></div><span className={`status-dot ${plcOnline ? 'active' : ''}`} /></div><div className="memory-list">{['Vermelho', 'Laranja', 'Amarelo', 'Verde', 'Azul'].map((name, index) => <div className="memory-row" key={name}><div className={`memory-swatch ${['red', 'orange', 'yellow', 'green', 'blue'][index]}`} /><div className="memory-name"><strong>{name}</strong><span>%M0.{index}</span></div><span className={`memory-value ${memory[index] ? 'on' : ''}`}>{memory[index] ? 'LIGADO' : 'DESLIGADO'}</span></div>)}</div><div className="state-footer"><span>Última leitura</span><strong>{plcOnline ? 'Sincronizada agora' : 'Aguardando agente Python'}</strong></div></aside>
    </section>
    <footer className="notice"><span className="notice-icon">!</span><span>{message}</span><span className="device-code">DISPOSITIVO: {DEVICE_CODE}</span></footer>
  </main>
}
