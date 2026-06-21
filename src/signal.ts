import type { TunerState, Signal, WeatherOffset, WeatherConfig } from './types';

export interface ValidationError {
  type: 'field' | 'range' | 'intensity' | 'fragment' | 'structure';
  index?: number;
  field?: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  signalsCount: number;
}

const VHF_MIN = 0;
const VHF_MAX = 250;
const UHF_MIN = 100;
const UHF_MAX = 800;
const ANTENNA_MIN = 0;
const ANTENNA_MAX = 360;
const INTENSITY_MIN = 0;
const INTENSITY_MAX = 1;

function isValidRangeTuple(
  value: unknown,
  min: number,
  max: number,
  fieldName: string,
  index?: number,
  allowAnyNumber: boolean = false
): ValidationError | null {
  if (!Array.isArray(value) || value.length !== 2) {
    return { type: 'range', index, field: fieldName, message: `${fieldName} 必须是包含两个数字的数组 [min, max]` };
  }
  const [low, high] = value as [number, number];
  if (typeof low !== 'number' || typeof high !== 'number' || Number.isNaN(low) || Number.isNaN(high)) {
    return { type: 'range', index, field: fieldName, message: `${fieldName} 的值必须是有效数字` };
  }
  if (low > high) {
    return { type: 'range', index, field: fieldName, message: `${fieldName} 起始值 ${low} 不能大于结束值 ${high}` };
  }
  if (!allowAnyNumber && (low < min || high > max)) {
    return { type: 'range', index, field: fieldName, message: `${fieldName} 超出有效范围 [${min}, ${max}]，实际为 [${low}, ${high}]` };
  }
  return null;
}

function validateSignal(signal: unknown, index: number): ValidationError[] {
  const errors: ValidationError[] = [];

  if (typeof signal !== 'object' || signal === null || Array.isArray(signal)) {
    return [{ type: 'structure', index, message: `第 ${index + 1} 条信号不是有效的对象` }];
  }

  const s = signal as Record<string, unknown>;

  const requiredFields = [
    'id', 'vhfRange', 'uhfRange', 'antennaAngle',
    'name', 'fragmentPath', 'description', 'intensity', 'weatherAffected'
  ];

  for (const field of requiredFields) {
    if (!(field in s)) {
      errors.push({ type: 'field', index, field, message: `缺少必需字段: ${field}` });
    }
  }

  if (errors.some(e => e.field === 'id')) return errors;
  if (typeof s.id !== 'string' || s.id.trim() === '') {
    errors.push({ type: 'field', index, field: 'id', message: 'id 必须是非空字符串' });
  }

  if (errors.some(e => e.field === 'name')) return errors;
  if (typeof s.name !== 'string' || s.name.trim() === '') {
    errors.push({ type: 'field', index, field: 'name', message: 'name 必须是非空字符串' });
  }

  if (errors.some(e => e.field === 'description')) return errors;
  if (typeof s.description !== 'string') {
    errors.push({ type: 'field', index, field: 'description', message: 'description 必须是字符串' });
  }

  if (errors.some(e => e.field === 'weatherAffected')) return errors;
  if (typeof s.weatherAffected !== 'boolean') {
    errors.push({ type: 'field', index, field: 'weatherAffected', message: 'weatherAffected 必须是布尔值' });
  }

  if (!errors.some(e => e.field === 'vhfRange')) {
    const err = isValidRangeTuple(s.vhfRange, VHF_MIN, VHF_MAX, 'vhfRange', index);
    if (err) errors.push(err);
  }

  if (!errors.some(e => e.field === 'uhfRange')) {
    const err = isValidRangeTuple(s.uhfRange, UHF_MIN, UHF_MAX, 'uhfRange', index);
    if (err) errors.push(err);
  }

  if (!errors.some(e => e.field === 'antennaAngle')) {
    const err = isValidRangeTuple(s.antennaAngle, ANTENNA_MIN, ANTENNA_MAX, 'antennaAngle', index);
    if (err) errors.push(err);
  }

  if (!errors.some(e => e.field === 'intensity')) {
    if (typeof s.intensity !== 'number' || Number.isNaN(s.intensity)) {
      errors.push({ type: 'intensity', index, field: 'intensity', message: 'intensity 必须是有效数字' });
    } else if (s.intensity < INTENSITY_MIN || s.intensity > INTENSITY_MAX) {
      errors.push({ type: 'intensity', index, field: 'intensity', message: `intensity 必须在 [0, 1] 范围内，实际为 ${s.intensity}` });
    }
  }

  if (!errors.some(e => e.field === 'fragmentPath')) {
    if (typeof s.fragmentPath !== 'string') {
      errors.push({ type: 'fragment', index, field: 'fragmentPath', message: 'fragmentPath 必须是字符串' });
    } else if (!s.fragmentPath.startsWith('#')) {
      errors.push({ type: 'fragment', index, field: 'fragmentPath', message: `fragmentPath 必须以 '#' 开头` });
    } else {
      const binaryPart = s.fragmentPath.substring(1);
      if (binaryPart.length === 0) {
        errors.push({ type: 'fragment', index, field: 'fragmentPath', message: 'fragmentPath 在 # 后必须包含二进制数据' });
      } else if (!/^[01]+$/.test(binaryPart)) {
        errors.push({ type: 'fragment', index, field: 'fragmentPath', message: `fragmentPath 在 # 后只能包含 0 和 1，实际包含无效字符` });
      }
    }
  }

  return errors;
}

export function validateSignalsData(data: unknown): ValidationResult {
  const errors: ValidationError[] = [];

  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { valid: false, errors: [{ type: 'structure', message: '根节点必须是包含 signals 和 weatherConfig 的对象' }], signalsCount: 0 };
  }

  const obj = data as Record<string, unknown>;

  if (!('signals' in obj)) {
    errors.push({ type: 'structure', message: '缺少必需的顶层字段: signals' });
  }
  if (!('weatherConfig' in obj)) {
    errors.push({ type: 'structure', message: '缺少必需的顶层字段: weatherConfig' });
  }

  if (errors.length > 0) {
    return { valid: false, errors, signalsCount: 0 };
  }

  if (!Array.isArray(obj.signals)) {
    errors.push({ type: 'structure', message: 'signals 必须是数组' });
    return { valid: false, errors, signalsCount: 0 };
  }

  const signals = obj.signals as unknown[];
  if (signals.length === 0) {
    errors.push({ type: 'structure', message: 'signals 数组不能为空' });
    return { valid: false, errors, signalsCount: 0 };
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < signals.length; i++) {
    const signalErrors = validateSignal(signals[i], i);
    errors.push(...signalErrors);

    const sig = signals[i] as Record<string, unknown>;
    if (sig && typeof sig.id === 'string') {
      if (seenIds.has(sig.id)) {
        errors.push({ type: 'field', index: i, field: 'id', message: `id '${sig.id}' 重复出现` });
      } else {
        seenIds.add(sig.id);
      }
    }
  }

  if (typeof obj.weatherConfig !== 'object' || obj.weatherConfig === null || Array.isArray(obj.weatherConfig)) {
    errors.push({ type: 'structure', message: 'weatherConfig 必须是对象' });
  } else {
    const wc = obj.weatherConfig as Record<string, unknown>;
    if (!('baseOffset' in wc)) {
      errors.push({ type: 'structure', message: 'weatherConfig 缺少字段: baseOffset' });
    }
    if (!('intervalMs' in wc)) {
      errors.push({ type: 'structure', message: 'weatherConfig 缺少字段: intervalMs' });
    }
    if (!('stormIntensity' in wc)) {
      errors.push({ type: 'structure', message: 'weatherConfig 缺少字段: stormIntensity' });
    }
    if ('intervalMs' in wc && (typeof wc.intervalMs !== 'number' || wc.intervalMs <= 0 || Number.isNaN(wc.intervalMs))) {
      errors.push({ type: 'structure', message: 'weatherConfig.intervalMs 必须是正数' });
    }
    if ('stormIntensity' in wc && (typeof wc.stormIntensity !== 'number' || wc.stormIntensity < 0 || wc.stormIntensity > 1 || Number.isNaN(wc.stormIntensity))) {
      errors.push({ type: 'structure', message: 'weatherConfig.stormIntensity 必须在 [0, 1] 范围内' });
    }

    if ('baseOffset' in wc) {
      if (typeof wc.baseOffset !== 'object' || wc.baseOffset === null || Array.isArray(wc.baseOffset)) {
        errors.push({ type: 'structure', message: 'weatherConfig.baseOffset 必须是对象' });
      } else {
        const bo = wc.baseOffset as Record<string, unknown>;
        const shiftFields = ['vhfShift', 'uhfShift', 'antennaShift'];
        for (const f of shiftFields) {
          if (!(f in bo)) {
            errors.push({ type: 'structure', message: `weatherConfig.baseOffset 缺少字段: ${f}` });
          } else {
            const err = isValidRangeTuple(
              bo[f],
              -Infinity,
              Infinity,
              `weatherConfig.baseOffset.${f}`,
              undefined,
              true
            );
            if (err) errors.push(err);
          }
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    signalsCount: signals.length
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function inverseLerp(min: number, max: number, value: number): number {
  if (max === min) return 0;
  return clamp((value - min) / (max - min), 0, 1);
}

export function centerOfRange(range: [number, number]): number {
  return (range[0] + range[1]) / 2;
}

export function calculateMatchStrength(
  value: number,
  range: [number, number],
  falloff: number = 15
): number {
  const center = centerOfRange(range);
  const halfWidth = (range[1] - range[0]) / 2;
  const distance = Math.abs(value - center);

  if (distance <= halfWidth) {
    const normalized = inverseLerp(halfWidth, 0, distance);
    return Math.pow(normalized, 0.5);
  } else {
    const outside = distance - halfWidth;
    return Math.max(0, Math.exp(-outside / falloff));
  }
}

export interface SignalMatch {
  signal: Signal | null;
  strength: number;
  vhfMatch: number;
  uhfMatch: number;
  antennaMatch: number;
}

export function findBestSignalMatch(
  tuner: TunerState,
  signals: Signal[],
  weatherOffset: WeatherOffset
): SignalMatch {
  let bestMatch: SignalMatch = {
    signal: null,
    strength: 0,
    vhfMatch: 0,
    uhfMatch: 0,
    antennaMatch: 0
  };

  for (const signal of signals) {
    let effectiveVhfRange: [number, number] = [...signal.vhfRange] as [number, number];
    let effectiveUhfRange: [number, number] = [...signal.uhfRange] as [number, number];
    let effectiveAntennaRange: [number, number] = [...signal.antennaAngle] as [number, number];

    if (signal.weatherAffected) {
      effectiveVhfRange = [
        effectiveVhfRange[0] + weatherOffset.vhfShift,
        effectiveVhfRange[1] + weatherOffset.vhfShift
      ];
      effectiveUhfRange = [
        effectiveUhfRange[0] + weatherOffset.uhfShift,
        effectiveUhfRange[1] + weatherOffset.uhfShift
      ];
      effectiveAntennaRange = [
        effectiveAntennaRange[0] + weatherOffset.antennaShift,
        effectiveAntennaRange[1] + weatherOffset.antennaShift
      ];
    }

    const vhfMatch = calculateMatchStrength(tuner.vhf, effectiveVhfRange, 12);
    const uhfMatch = calculateMatchStrength(tuner.uhf, effectiveUhfRange, 30);
    const antennaMatch = calculateMatchStrength(tuner.antenna, effectiveAntennaRange, 25);

    const combinedStrength = (vhfMatch * 0.35 + uhfMatch * 0.35 + antennaMatch * 0.3) * signal.intensity;

    if (combinedStrength > bestMatch.strength) {
      bestMatch = {
        signal,
        strength: combinedStrength,
        vhfMatch,
        uhfMatch,
        antennaMatch
      };
    }
  }

  return bestMatch;
}

export function getSignalColor(signal: Signal | null, strength: number): [number, number, number] {
  if (!signal || strength < 0.1) {
    return [0.08, 0.08, 0.1];
  }

  const hue = signal.id === 'signal_01' ? 0.0
    : signal.id === 'signal_02' ? 0.62
    : signal.id === 'signal_03' ? 0.33
    : 0.12;

  const sat = 0.7 * strength;
  const light = 0.35 * strength;

  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs((hue * 6) % 2 - 1));
  const m = light - c / 2;

  let r = 0, g = 0, b = 0;
  if (hue < 1/6) { r = c; g = x; }
  else if (hue < 2/6) { r = x; g = c; }
  else if (hue < 3/6) { g = c; b = x; }
  else if (hue < 4/6) { g = x; b = c; }
  else if (hue < 5/6) { r = x; b = c; }
  else { r = c; b = x; }

  return [r + m, g + m, b + m];
}

export class WeatherSystem {
  private config: WeatherConfig;
  private offset: WeatherOffset;
  private targetOffset: WeatherOffset;
  private lastUpdate: number;
  private stormPulse: number = 0;
  private flashActive: boolean = false;
  private flashTimer: number = 0;

  constructor(config: WeatherConfig) {
    this.config = config;
    this.offset = { vhfShift: 0, uhfShift: 0, antennaShift: 0 };
    this.targetOffset = { vhfShift: 0, uhfShift: 0, antennaShift: 0 };
    this.lastUpdate = Date.now();
    this.generateNewTarget();
  }

  private generateNewTarget(): void {
    const { vhfShift, uhfShift, antennaShift } = this.config.baseOffset;
    this.targetOffset = {
      vhfShift: vhfShift[0] + Math.random() * (vhfShift[1] - vhfShift[0]),
      uhfShift: uhfShift[0] + Math.random() * (uhfShift[1] - uhfShift[0]),
      antennaShift: antennaShift[0] + Math.random() * (antennaShift[1] - antennaShift[0])
    };
  }

  update(): { offset: WeatherOffset; rainIntensity: number; flash: boolean } {
    const now = Date.now();

    if (now - this.lastUpdate > this.config.intervalMs) {
      this.generateNewTarget();
      this.lastUpdate = now;
    }

    const smoothFactor = 0.008;
    this.offset.vhfShift += (this.targetOffset.vhfShift - this.offset.vhfShift) * smoothFactor;
    this.offset.uhfShift += (this.targetOffset.uhfShift - this.offset.uhfShift) * smoothFactor;
    this.offset.antennaShift += (this.targetOffset.antennaShift - this.offset.antennaShift) * smoothFactor;

    this.stormPulse = 0.5 + 0.5 * Math.sin(now * 0.001) * Math.sin(now * 0.0007);
    const rainIntensity = this.config.stormIntensity * (0.6 + 0.4 * this.stormPulse);

    if (!this.flashActive && Math.random() < 0.003) {
      this.flashActive = true;
      this.flashTimer = 0.08 + Math.random() * 0.12;
    }

    if (this.flashActive) {
      this.flashTimer -= 0.016;
      if (this.flashTimer <= 0) {
        this.flashActive = false;
      }
    }

    return {
      offset: this.offset,
      rainIntensity,
      flash: this.flashActive
    };
  }
}
