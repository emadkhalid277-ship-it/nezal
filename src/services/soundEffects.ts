// Non-musical Web Audio API Sound Effects + Haptics Library for NIZAL (نِزال)
// Synthesizes crisp, punchy UI, buzzer, stopwatch, heartbeat, bell, and confetti-pop sounds with zero music and zero external files.

const SOUND_ENABLED_KEY = 'nizal_sfx_enabled_v1';
const SOUND_VOLUME_KEY = 'nizal_sfx_volume_v1';
const HAPTICS_ENABLED_KEY = 'nizal_haptics_enabled_v1';

type SoundListener = (enabled: boolean) => void;
type VolumeListener = (volume: number) => void;
type HapticsListener = (enabled: boolean) => void;

class SoundEffectsManager {
  private ctx: AudioContext | null = null;
  private enabled: boolean = true;
  private volume: number = 0.85;
  private hapticsEnabled: boolean = true;
  private listeners: Set<SoundListener> = new Set();
  private volumeListeners: Set<VolumeListener> = new Set();
  private hapticsListeners: Set<HapticsListener> = new Set();
  private lastVariationIndex: Record<string, number> = {};
  private isUnlocked: boolean = false;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(SOUND_ENABLED_KEY);
        if (saved !== null) this.enabled = saved === 'true';
        const savedVol = localStorage.getItem(SOUND_VOLUME_KEY);
        if (savedVol !== null) {
          const parsed = Number(savedVol);
          if (Number.isFinite(parsed)) this.volume = Math.max(0, Math.min(1, parsed));
        }
        const savedHap = localStorage.getItem(HAPTICS_ENABLED_KEY);
        if (savedHap !== null) this.hapticsEnabled = savedHap === 'true';
      } catch {
        // ignore storage errors
      }

      const unlockHandler = () => {
        this.unlock();
        if (this.isUnlocked) {
          window.removeEventListener('pointerdown', unlockHandler);
          window.removeEventListener('keydown', unlockHandler);
          window.removeEventListener('touchstart', unlockHandler);
        }
      };

      window.addEventListener('pointerdown', unlockHandler, { passive: true });
      window.addEventListener('keydown', unlockHandler, { passive: true });
      window.addEventListener('touchstart', unlockHandler, { passive: true });
    }
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    try {
      const ctx = this.getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      this.isUnlocked = true;
    } catch {
      // ignore
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getVolume(): number {
    return this.volume;
  }

  public isHapticsEnabled(): boolean {
    return this.hapticsEnabled;
  }

  public setEnabled(value: boolean): void {
    this.enabled = value;
    try {
      localStorage.setItem(SOUND_ENABLED_KEY, String(value));
    } catch {
      // ignore
    }
    this.listeners.forEach((cb) => cb(this.enabled));
    if (value) {
      this.unlock();
      this.playTileOpen();
    }
  }

  public setVolume(next: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(next) ? next : 0.85));
    this.volume = clamped;
    try {
      localStorage.setItem(SOUND_VOLUME_KEY, String(clamped));
    } catch {
      // ignore
    }
    this.volumeListeners.forEach((cb) => cb(clamped));
  }

  public setHapticsEnabled(value: boolean): void {
    this.hapticsEnabled = value;
    try {
      localStorage.setItem(HAPTICS_ENABLED_KEY, String(value));
    } catch {
      // ignore
    }
    this.hapticsListeners.forEach((cb) => cb(value));
    if (value) this.vibrate(20);
  }

  public toggle(): boolean {
    const next = !this.enabled;
    this.setEnabled(next);
    return next;
  }

  public subscribe(listener: SoundListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeVolume(listener: VolumeListener): () => void {
    this.volumeListeners.add(listener);
    return () => {
      this.volumeListeners.delete(listener);
    };
  }

  public subscribeHaptics(listener: HapticsListener): () => void {
    this.hapticsListeners.add(listener);
    return () => {
      this.hapticsListeners.delete(listener);
    };
  }

  public vibrate(pattern: number | number[]): void {
    if (!this.hapticsEnabled || typeof navigator === 'undefined') return;
    try {
      if (typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // ignore unsupported vibrate calls
    }
  }

  private scaled(peak: number): number {
    return Math.max(0.0001, peak * this.volume);
  }

  private pickVariation(key: string, count: number): number {
    const prev = this.lastVariationIndex[key];
    let idx = Math.floor(Math.random() * count);
    if (count > 1 && idx === prev) {
      idx = (idx + 1 + Math.floor(Math.random() * (count - 1))) % count;
    }
    this.lastVariationIndex[key] = idx;
    return idx;
  }

  private playNoiseBurst(
    ctx: AudioContext,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    gainPeak: number,
    q: number = 1.2
  ): void {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, freqEnd),
        startTime + duration
      );
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(this.scaled(gainPeak), startTime + Math.min(0.014, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    source.start(startTime);
    source.stop(startTime + duration + 0.01);
  }

  private playTone(
    ctx: AudioContext,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    startTime: number,
    duration: number,
    gainPeak: number,
    lowpassHz?: number
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(30, freqEnd),
        startTime + duration
      );
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(this.scaled(gainPeak), startTime + Math.min(0.012, duration * 0.15));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    if (lowpassHz) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lowpassHz, startTime);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  /**
   * 1. أصوات متنوعة وحماسية عند الإجابة الصحيحة (بدون موسيقى)
   */
  public playCorrect(): void {
    this.vibrate([25, 35, 45]);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const variant = this.pickVariation('correct', 4);

    if (variant === 0) {
      this.playTone(ctx, 'sine', 1046, 1046, now, 0.44, 0.28);
      this.playTone(ctx, 'sine', 2092, 2092, now, 0.24, 0.1);
      this.playNoiseBurst(ctx, now, 0.03, 'highpass', 3000, 5200, 0.07);
    } else if (variant === 1) {
      this.playTone(ctx, 'sine', 988, 988, now, 0.16, 0.23);
      this.playTone(ctx, 'sine', 1976, 1976, now, 0.1, 0.07);
      this.playTone(ctx, 'sine', 1318, 1318, now + 0.085, 0.38, 0.27);
      this.playTone(ctx, 'sine', 2636, 2636, now + 0.085, 0.22, 0.08);
    } else if (variant === 2) {
      this.playTone(ctx, 'sine', 640, 1320, now, 0.1, 0.24);
      this.playTone(ctx, 'sine', 1520, 1520, now + 0.07, 0.32, 0.23);
      this.playNoiseBurst(ctx, now + 0.045, 0.12, 'bandpass', 4200, 6500, 0.07, 2.0);
    } else {
      this.playTone(ctx, 'triangle', 740, 860, now, 0.065, 0.25);
      this.playTone(ctx, 'sine', 1175, 1175, now + 0.06, 0.38, 0.27);
      this.playTone(ctx, 'sine', 2350, 2350, now + 0.06, 0.18, 0.07);
    }
  }

  /**
   * 1.ب. صوت مميز لكل فريق عند تسجيل نقطة
   */
  public playTeamScore(teamIndex: number): void {
    this.vibrate([20, 30, 40]);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const slot = ((Math.floor(teamIndex) % 4) + 4) % 4;

    if (slot === 0) {
      this.playNoiseBurst(ctx, now, 0.025, 'highpass', 3400, 5600, 0.08);
      this.playTone(ctx, 'sine', 1175, 1175, now, 0.38, 0.28);
      this.playTone(ctx, 'sine', 2350, 2350, now, 0.2, 0.08);
      this.playTone(ctx, 'sine', 1568, 1568, now + 0.075, 0.28, 0.19);
    } else if (slot === 1) {
      this.playTone(ctx, 'triangle', 540, 980, now, 0.08, 0.26);
      this.playNoiseBurst(ctx, now, 0.03, 'bandpass', 1800, 3200, 0.09, 1.8);
      this.playTone(ctx, 'sine', 1318, 1318, now + 0.075, 0.36, 0.27);
      this.playTone(ctx, 'sine', 2636, 2636, now + 0.075, 0.16, 0.07);
    } else if (slot === 2) {
      this.playNoiseBurst(ctx, now, 0.03, 'bandpass', 2400, 4200, 0.08, 1.5);
      this.playTone(ctx, 'sine', 659, 659, now, 0.4, 0.28);
      this.playTone(ctx, 'triangle', 988, 988, now + 0.085, 0.32, 0.18);
      this.playTone(ctx, 'sine', 1976, 1976, now + 0.085, 0.16, 0.06);
    } else {
      this.playNoiseBurst(ctx, now, 0.02, 'highpass', 2800, 4500, 0.09);
      this.playTone(ctx, 'sine', 880, 920, now, 0.09, 0.22);
      this.playNoiseBurst(ctx, now + 0.055, 0.02, 'highpass', 3000, 4800, 0.09);
      this.playTone(ctx, 'sine', 1109, 1140, now + 0.055, 0.1, 0.23);
      this.playTone(ctx, 'sine', 1480, 1480, now + 0.11, 0.36, 0.27);
      this.playTone(ctx, 'sine', 2960, 2960, now + 0.11, 0.16, 0.07);
    }
  }

  /**
   * 2. أصوات واضحة وحازمة عند الإجابة الخاطئة (بدون موسيقى)
   */
  public playWrong(): void {
    this.vibrate([70, 40, 90]);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const variant = this.pickVariation('wrong', 4);

    if (variant === 0) {
      this.playTone(ctx, 'sawtooth', 165, 132, now, 0.32, 0.21, 520);
      this.playTone(ctx, 'triangle', 155, 128, now, 0.32, 0.18, 420);
    } else if (variant === 1) {
      this.playTone(ctx, 'sawtooth', 185, 168, now, 0.11, 0.2, 540);
      this.playTone(ctx, 'sawtooth', 150, 118, now + 0.13, 0.24, 0.22, 460);
    } else if (variant === 2) {
      this.playTone(ctx, 'sine', 220, 68, now, 0.26, 0.3);
      this.playNoiseBurst(ctx, now, 0.09, 'lowpass', 520, 180, 0.17);
    } else {
      this.playTone(ctx, 'square', 142, 114, now, 0.22, 0.14, 420);
      this.playNoiseBurst(ctx, now, 0.06, 'bandpass', 640, 280, 0.12, 1.5);
    }
  }

  /**
   * 3. أصوات انطلاق التحدي (جرس حلبة / ساعة انطلاق بدون موسيقى)
   */
  public playChallengeStart(): void {
    this.vibrate([35, 30, 55]);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const variant = this.pickVariation('start', 3);

    if (variant === 0) {
      this.playNoiseBurst(ctx, now, 0.22, 'bandpass', 300, 2400, 0.16, 1.0);
      this.playTone(ctx, 'sine', 880, 880, now + 0.05, 0.22, 0.24);
      this.playTone(ctx, 'sine', 1760, 1760, now + 0.05, 0.14, 0.08);
      this.playTone(ctx, 'sine', 1175, 1175, now + 0.18, 0.45, 0.28);
      this.playTone(ctx, 'sine', 2350, 2350, now + 0.18, 0.25, 0.09);
    } else if (variant === 1) {
      this.playTone(ctx, 'sine', 220, 110, now, 0.18, 0.25);
      this.playNoiseBurst(ctx, now, 0.18, 'lowpass', 1800, 450, 0.14);
      this.playTone(ctx, 'sine', 1046, 1046, now + 0.04, 0.55, 0.28);
      this.playTone(ctx, 'triangle', 1568, 1568, now + 0.04, 0.35, 0.09);
    } else {
      this.playNoiseBurst(ctx, now, 0.025, 'highpass', 2200, 3500, 0.14);
      this.playNoiseBurst(ctx, now + 0.12, 0.025, 'highpass', 2600, 4000, 0.16);
      this.playTone(ctx, 'sine', 1318, 1318, now + 0.24, 0.46, 0.27);
      this.playTone(ctx, 'sine', 2636, 2636, now + 0.24, 0.22, 0.08);
    }
  }

  /**
   * 4. نقرة فتح خانة سؤال
   */
  public playTileOpen(): void {
    this.vibrate(14);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 420, 780, now, 0.075, 0.19);
    this.playNoiseBurst(ctx, now, 0.03, 'bandpass', 1900, 3200, 0.07);
  }

  /**
   * 5. كشف الإجابة الصحيحة (تقليب بطاقة ناعم)
   */
  public playAnswerReveal(): void {
    this.vibrate(18);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.playNoiseBurst(ctx, now, 0.11, 'bandpass', 1000, 3400, 0.12, 1.4);
    this.playTone(ctx, 'sine', 660, 920, now + 0.03, 0.13, 0.15);
  }

  /**
   * 6. تكتكة المؤقت المتصاعدة (تصبح أقوى مع نبضة قلب في آخر 3 ثوانٍ)
   */
  public playTimerTick(secondsLeft?: number): void {
    const isFinalThree = typeof secondsLeft === 'number' && secondsLeft > 0 && secondsLeft <= 3;
    const isUrgentTen = typeof secondsLeft === 'number' && secondsLeft > 0 && secondsLeft <= 10;

    if (isFinalThree) {
      this.vibrate(42);
    } else if (isUrgentTen) {
      this.vibrate(20);
    }

    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (isFinalThree) {
      // Dramatic low heartbeat thump + sharp stopwatch click (zero music!)
      this.playTone(ctx, 'sine', 120, 48, now, 0.16, 0.34);
      this.playNoiseBurst(ctx, now, 0.028, 'bandpass', 3600, 5200, 0.16, 2.8);
      this.playTone(ctx, 'triangle', 1120, 820, now, 0.04, 0.16);
      this.playTone(ctx, 'sine', 96, 44, now + 0.13, 0.12, 0.22);
    } else if (isUrgentTen) {
      // Crisp urgent double-tick
      this.playNoiseBurst(ctx, now, 0.024, 'bandpass', 3300, 4800, 0.14, 2.6);
      this.playTone(ctx, 'triangle', 980, 720, now, 0.035, 0.14);
    } else {
      // Subtle crisp clock tick
      this.playNoiseBurst(ctx, now, 0.02, 'bandpass', 3000, 4400, 0.1, 2.5);
      this.playTone(ctx, 'triangle', 880, 640, now, 0.028, 0.09);
    }
  }

  /**
   * 7. جرس وبازر انتهاء الوقت (قوي وحاسم)
   */
  public playTimeUp(): void {
    this.vibrate([120, 60, 180]);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Punchy low buzzer + twin mechanical bell strike
    this.playTone(ctx, 'sawtooth', 165, 110, now, 0.38, 0.19, 540);
    this.playTone(ctx, 'triangle', 880, 880, now, 0.14, 0.26);
    this.playTone(ctx, 'triangle', 880, 880, now + 0.16, 0.34, 0.29);
    this.playNoiseBurst(ctx, now, 0.05, 'highpass', 2600, 4400, 0.09);
  }

  /**
   * 8. ضغطة زر الجرس / الاستعداد للإجابة
   */
  public playBuzzIn(): void {
    this.vibrate(45);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Snappy game-show desk slap + clean ping
    this.playNoiseBurst(ctx, now, 0.035, 'bandpass', 1200, 2600, 0.16, 1.4);
    this.playTone(ctx, 'sine', 784, 1120, now, 0.14, 0.25);
    this.playTone(ctx, 'sine', 1568, 1568, now + 0.04, 0.2, 0.1);
  }

  /**
   * 9. صوت انتهاء المباراة والفوز (فرقعة قصاصات + جرس احتفال مزدوج بدون موسيقى)
   */
  public playMatchWin(): void {
    this.vibrate([50, 40, 80, 40, 140]);
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Twin confetti poppers
    this.playTone(ctx, 'sine', 240, 72, now, 0.12, 0.26);
    this.playNoiseBurst(ctx, now + 0.02, 0.24, 'bandpass', 1700, 5600, 0.19, 0.9);
    this.playTone(ctx, 'sine', 280, 90, now + 0.18, 0.1, 0.2);
    this.playNoiseBurst(ctx, now + 0.2, 0.22, 'bandpass', 2200, 6400, 0.15, 1.0);
    // Crisp celebratory arena bell strikes
    this.playTone(ctx, 'sine', 1046, 1046, now + 0.1, 0.24, 0.25);
    this.playTone(ctx, 'sine', 1396, 1396, now + 0.24, 0.58, 0.3);
    this.playTone(ctx, 'sine', 2792, 2792, now + 0.24, 0.3, 0.1);
  }
}

export const soundFX = new SoundEffectsManager();
