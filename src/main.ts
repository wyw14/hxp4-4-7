import { CRTRenderer } from './renderer';
import { AudioManager } from './audio';
import { KnobController, type KnobParam } from './knobs';
import {
  findBestSignalMatch,
  getSignalColor,
  WeatherSystem,
  lerp,
  validateSignalsData,
  type SignalMatch,
  type ValidationResult
} from './signal';
import type { Signal, SignalsData, TunerState, WeatherOffset } from './types';

class Game {
  private renderer: CRTRenderer | null = null;
  private audioManager: AudioManager;
  private knobController: KnobController | null = null;
  private weatherSystem: WeatherSystem | null = null;

  private signals: Signal[] = [];
  private tuner: TunerState = { vhf: 100, uhf: 400, antenna: 180 };
  private weatherOffset: WeatherOffset = { vhfShift: 0, uhfShift: 0, antennaShift: 0 };
  private currentMatch: SignalMatch = { signal: null, strength: 0, vhfMatch: 0, uhfMatch: 0, antennaMatch: 0 };

  private smoothedStrength: number = 0;
  private smoothedDistortion: number = 1;
  private smoothedStatic: number = 1;
  private smoothedVhsTint: number = 0;
  private smoothedSignalColor: [number, number, number] = [0.08, 0.08, 0.1];

  private foundSignals: Set<string> = new Set();
  private signalOverlayActive: boolean = false;
  private binaryStream: string = '';
  private binaryTimer: number = 0;

  private elements: {
    signalFill: HTMLElement;
    signalOverlay: HTMLElement;
    signalName: HTMLElement;
    signalDescription: HTMLElement;
    binaryStream: HTMLElement;
    foundCount: HTMLElement;
    audioToggle: HTMLButtonElement;
    importButton: HTMLButtonElement;
    importFileInput: HTMLInputElement;
    reportModal: HTMLElement;
    reportHeader: HTMLElement;
    reportBody: HTMLElement;
    reportCloseBtn: HTMLButtonElement;
  };

  constructor() {
    this.audioManager = new AudioManager();
    this.elements = this.getElements();
  }

  private getElements() {
    const get = (id: string): HTMLElement => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`Element not found: ${id}`);
      return el;
    };

    return {
      signalFill: get('signalFill'),
      signalOverlay: get('signalOverlay'),
      signalName: get('signalOverlay').querySelector('.signal-name') as HTMLElement,
      signalDescription: get('signalOverlay').querySelector('.signal-description') as HTMLElement,
      binaryStream: get('signalOverlay').querySelector('.binary-stream') as HTMLElement,
      foundCount: get('foundCount'),
      audioToggle: get('audioToggle') as HTMLButtonElement,
      importButton: get('importButton') as HTMLButtonElement,
      importFileInput: get('importFileInput') as HTMLInputElement,
      reportModal: get('reportModal'),
      reportHeader: get('reportHeader'),
      reportBody: get('reportBody'),
      reportCloseBtn: get('reportCloseBtn') as HTMLButtonElement
    };
  }

  async init(): Promise<void> {
    try {
      const signalsData = await this.loadSignals();
      this.signals = signalsData.signals;
      this.weatherSystem = new WeatherSystem(signalsData.weatherConfig);
    } catch (e) {
      console.error('Failed to load signals:', e);
      return;
    }

    const canvas = document.getElementById('glCanvas') as HTMLCanvasElement;
    this.renderer = new CRTRenderer(canvas);

    this.knobController = new KnobController([
      {
        param: 'vhf',
        element: document.getElementById('vhfKnob')!,
        valueElement: document.getElementById('vhfValue')!,
        min: 0,
        max: 250,
        initialValue: 100,
        sensitivity: 0.8
      },
      {
        param: 'uhf',
        element: document.getElementById('uhfKnob')!,
        valueElement: document.getElementById('uhfValue')!,
        min: 100,
        max: 800,
        initialValue: 400,
        sensitivity: 1.2
      },
      {
        param: 'antenna',
        element: document.getElementById('antennaKnob')!,
        valueElement: document.getElementById('antennaValue')!,
        min: 0,
        max: 360,
        initialValue: 180,
        sensitivity: 1.5
      }
    ], (param: KnobParam, value: number) => {
      this.tuner[param] = value;
    });

    this.elements.audioToggle.addEventListener('click', async () => {
      if (!this.audioManager['isInitialized']) {
        await this.audioManager.init();
      }
      this.audioManager.resume();
      const enabled = this.audioManager.toggle();
      this.elements.audioToggle.classList.toggle('active', enabled);
    });

    this.elements.importButton.addEventListener('click', () => {
      this.elements.importFileInput.click();
    });

    this.elements.importFileInput.addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.files && input.files.length > 0) {
        this.handleImportFile(input.files[0]);
      }
      input.value = '';
    });

    this.elements.reportCloseBtn.addEventListener('click', () => {
      this.hideReportModal();
    });

    this.elements.reportModal.addEventListener('click', (e) => {
      if (e.target === this.elements.reportModal) {
        this.hideReportModal();
      }
    });

    window.addEventListener('resize', () => {
      this.renderer?.resize();
    });

    void this.knobController;

    this.animate();
  }

  private async loadSignals(): Promise<SignalsData> {
    const response = await fetch('/signals.json');
    if (!response.ok) throw new Error('Failed to load signals');
    return response.json();
  }

  private async handleImportFile(file: File): Promise<void> {
    let parsed: unknown;
    let validation: ValidationResult;

    try {
      const text = await file.text();
      try {
        parsed = JSON.parse(text);
      } catch (jsonErr) {
        this.showReportModal({
          valid: false,
          errors: [{ type: 'structure', message: `JSON 解析失败: ${(jsonErr as Error).message}` }],
          signalsCount: 0
        }, file.name);
        return;
      }
    } catch (err) {
      this.showReportModal({
        valid: false,
        errors: [{ type: 'structure', message: `文件读取失败: ${(err as Error).message}` }],
        signalsCount: 0
      }, file.name);
      return;
    }

    validation = validateSignalsData(parsed);
    if (!validation.valid) {
      this.showReportModal(validation, file.name);
      return;
    }

    let tempSignals: Signal[];
    let tempWeatherSystem: WeatherSystem;
    try {
      const newData = parsed as SignalsData;
      tempSignals = newData.signals;
      tempWeatherSystem = new WeatherSystem(newData.weatherConfig);
    } catch (err) {
      this.showReportModal({
        valid: false,
        errors: [{ type: 'structure', message: `构造天气系统失败: ${(err as Error).message}` }],
        signalsCount: validation.signalsCount
      }, file.name);
      return;
    }

    this.signals = tempSignals;
    this.weatherSystem = tempWeatherSystem;
    this.foundSignals = new Set<string>();
    this.elements.foundCount.textContent = `Signals found: 0 / ${this.signals.length}`;
    this.showReportModal(validation, file.name);
  }

  private showReportModal(result: ValidationResult, fileName: string): void {
    const { reportHeader, reportBody, reportModal } = this.elements;

    if (result.valid) {
      reportHeader.textContent = `✓ 导入成功 - ${fileName}`;
      reportHeader.className = 'report-header success';
      reportBody.innerHTML = `
        <div class="report-summary">
          <p>共检查 <strong>${result.signalsCount}</strong> 条信号，全部通过验证。</p>
          <p>当前频道已更新。</p>
        </div>
      `;
    } else {
      reportHeader.textContent = `✗ 验证失败 - ${fileName}`;
      reportHeader.className = 'report-header error';

      type TypeLabels = Record<'field' | 'range' | 'intensity' | 'fragment' | 'structure', string>;
      const typeLabels: TypeLabels = {
        field: '📋 字段错误',
        range: '📐 范围错误',
        intensity: '📊 强度错误',
        fragment: '🔢 片段格式错误',
        structure: '🏗️ 结构错误'
      };

      interface SignalErrors {
        field: string[];
        range: string[];
        intensity: string[];
        fragment: string[];
        structure: string[];
      }

      const grouped: Record<string, SignalErrors> = {};
      for (const err of result.errors) {
        let groupKey: string;
        if (err.index !== undefined) {
          groupKey = `第 ${err.index + 1} 条信号`;
        } else if (err.message.startsWith('weatherConfig')) {
          groupKey = '天气配置 (weatherConfig)';
        } else {
          groupKey = '整体结构';
        }

        if (!grouped[groupKey]) {
          grouped[groupKey] = {
            field: [], range: [], intensity: [], fragment: [], structure: []
          };
        }
        const t = err.type as keyof SignalErrors;
        grouped[groupKey][t].push(err.message);
      }

      let html = `<div class="report-summary"><p>共发现 <strong>${result.errors.length}</strong> 处错误，原频道已保留。</p></div>`;
      html += '<div class="report-errors">';
      for (const [groupKey, typeMap] of Object.entries(grouped)) {
        html += `<div class="error-group"><div class="error-group-title">${groupKey}</div>`;
        const types: (keyof SignalErrors)[] = ['structure', 'field', 'range', 'intensity', 'fragment'];
        for (const t of types) {
          const msgs = typeMap[t];
          if (msgs.length > 0) {
            html += `<div class="error-type-label">${typeLabels[t]} (${msgs.length})</div>`;
            html += '<ul>';
            for (const msg of msgs) {
              html += `<li>${msg}</li>`;
            }
            html += '</ul>';
          }
        }
        html += '</div>';
      }
      html += '</div>';
      reportBody.innerHTML = html;
    }

    reportModal.classList.remove('hidden');
  }

  private hideReportModal(): void {
    this.elements.reportModal.classList.add('hidden');
  }

  private updateSignalMatch(): void {
    this.currentMatch = findBestSignalMatch(this.tuner, this.signals, this.weatherOffset);
  }

  private updateSmoothing(): void {
    const targetStrength = this.currentMatch.strength;
    this.smoothedStrength = lerp(this.smoothedStrength, targetStrength, 0.12);

    const targetDistortion = 1 - this.smoothedStrength * 0.85;
    this.smoothedDistortion = lerp(this.smoothedDistortion, targetDistortion, 0.1);

    const targetStatic = 1 - this.smoothedStrength * 0.7;
    this.smoothedStatic = lerp(this.smoothedStatic, targetStatic, 0.15);

    const targetVhsTint = this.smoothedStrength > 0.4 ? this.smoothedStrength : 0;
    this.smoothedVhsTint = lerp(this.smoothedVhsTint, targetVhsTint, 0.08);

    const targetColor = getSignalColor(this.currentMatch.signal, this.smoothedStrength);
    this.smoothedSignalColor = [
      lerp(this.smoothedSignalColor[0], targetColor[0], 0.1),
      lerp(this.smoothedSignalColor[1], targetColor[1], 0.1),
      lerp(this.smoothedSignalColor[2], targetColor[2], 0.1)
    ];
  }

  private updateUI(): void {
    const fillPercent = Math.min(100, this.smoothedStrength * 100);
    this.elements.signalFill.style.width = `${fillPercent.toFixed(1)}%`;

    const shouldShowOverlay = this.smoothedStrength > 0.7;
    if (shouldShowOverlay !== this.signalOverlayActive) {
      this.signalOverlayActive = shouldShowOverlay;
      this.elements.signalOverlay.classList.toggle('active', shouldShowOverlay);

      if (shouldShowOverlay && this.currentMatch.signal) {
        const signal = this.currentMatch.signal;
        this.elements.signalName.textContent = signal.name;
        this.elements.signalDescription.textContent = signal.description;
        this.binaryStream = signal.fragmentPath;

        if (!this.foundSignals.has(signal.id)) {
          this.foundSignals.add(signal.id);
          this.elements.foundCount.textContent = `Signals found: ${this.foundSignals.size} / ${this.signals.length}`;
        }
      }
    }

    this.binaryTimer += 1;
    if (this.binaryTimer > 3 && this.signalOverlayActive) {
      this.binaryTimer = 0;
      const len = this.binaryStream.length;
      const extra = Math.floor(Math.random() * 12) + 4;
      let display = this.binaryStream;
      for (let i = 0; i < extra; i++) {
        display += Math.random() > 0.5 ? '1' : '0';
      }
      this.elements.binaryStream.textContent = display.substring(0, Math.min(len + extra, 80));
    }
  }

  private animate(): void {
    if (this.weatherSystem) {
      const weatherResult = this.weatherSystem.update();
      this.weatherOffset = weatherResult.offset;
      this.updateSignalMatch();
      this.updateSmoothing();

      if (this.renderer) {
        this.renderer.render({
          signalStrength: this.smoothedStrength,
          staticAmount: this.smoothedStatic,
          distortionAmount: this.smoothedDistortion,
          vhsTint: this.smoothedVhsTint,
          signalColor: this.smoothedSignalColor,
          rainIntensity: weatherResult.rainIntensity,
          flash: weatherResult.flash
        });
      }

      this.audioManager.setNoiseIntensity(this.smoothedStrength);
      if (this.currentMatch.signal && this.smoothedStrength > 0.3) {
        const baseFreq = this.currentMatch.signal.id === 'signal_01' ? 220
          : this.currentMatch.signal.id === 'signal_02' ? 440
          : this.currentMatch.signal.id === 'signal_03' ? 660
          : 330;
        const wobble = Math.sin(performance.now() * 0.008) * 15;
        this.audioManager.setSignalTone(baseFreq + wobble, this.smoothedStrength);
      } else {
        this.audioManager.setSignalTone(0, 0);
      }
      this.audioManager.update();

      this.updateUI();
    }

    requestAnimationFrame(() => this.animate());
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  const game = new Game();
  await game.init();
});
