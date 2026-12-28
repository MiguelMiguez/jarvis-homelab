import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VoiceStatus } from '../../../interfaces';
import { BUSY_HINT, ChatComposer } from './ChatComposer';
import type { VoiceInputState } from './voiceActions';

const noop = () => undefined;

const renderWithVoice = (voice: VoiceInputState) =>
  renderToStaticMarkup(
    createElement(ChatComposer, {
      draft: '',
      onDraftChange: noop,
      onSubmit: noop,
      onCancel: noop,
      busy: false,
      disabled: false,
      provider: 'ollama',
      onProviderChange: noop,
      providerOptions: [{ value: 'ollama', label: 'ollama' }],
      model: '',
      onModelChange: noop,
      modelOptions: [],
      modelsLoading: false,
      voice,
      onVoiceToggle: noop,
    }),
  );

const micButton = (html: string): string =>
  html.match(/<button\b[^>]*aria-label="[^"]*(?:voz|grabación|Transcribiendo)[^"]*"[^>]*>/)?.[0] ?? '';

const voice = (status: VoiceStatus, sttSupported = true): VoiceInputState => ({
  status,
  sttSupported,
  sttUnavailableReason: sttSupported ? undefined : 'Voz local (Wyoming Whisper) no está configurada en el servidor',
  maxRecordingMs: 60_000,
});

describe('ChatComposer settings', () => {
  it('renders provider/model selects and the collapsed summary toggle', () => {
    const html = renderWithVoice(voice('idle'));
    expect(html).toContain('<span class="sr-only">Opciones del mensaje: </span>ollama');
    expect(html).toContain('>Proveedor<');
    expect(html).toContain('>Modelo<');
    expect(html).not.toContain('Sensibilidad de la nueva conversación');
  });
});

describe('ChatComposer busy state', () => {
  it('shows the stop button and explains that switching conversation keeps the reply', () => {
    const html = renderToStaticMarkup(
      createElement(ChatComposer, {
        draft: 'pendiente',
        onDraftChange: noop,
        onSubmit: noop,
        onCancel: noop,
        busy: true,
        cancelling: true,
        disabled: false,
        provider: 'ollama',
        onProviderChange: noop,
        providerOptions: [{ value: 'ollama', label: 'ollama' }],
        model: '',
        onModelChange: noop,
        modelOptions: [],
        modelsLoading: false,
        voice: voice('idle'),
        onVoiceToggle: noop,
      }),
    );
    expect(html).toContain(BUSY_HINT);
    expect(html).toContain('aria-label="Deteniendo la respuesta…"');
    expect(html).not.toContain('aria-label="Enviar"');
  });
});

describe('ChatComposer mic button', () => {
  it('idle: record label with the limit, not pressed', () => {
    const button = micButton(renderWithVoice(voice('idle')));
    expect(button).toContain('aria-label="Grabar mensaje de voz (máx. 60 s)"');
    expect(button).toContain('aria-pressed="false"');
    expect(button).not.toContain('disabled');
  });

  it('recording: stop label, pressed, danger variant', () => {
    const button = micButton(renderWithVoice(voice('recording')));
    expect(button).toContain('aria-label="Detener grabación (máx. 60 s)"');
    expect(button).toContain('aria-pressed="true"');
    expect(button).toContain('icon-button--danger');
  });

  it('transcribing: busy and disabled', () => {
    const button = micButton(renderWithVoice(voice('transcribing')));
    expect(button).toContain('aria-label="Transcribiendo audio…"');
    expect(button).toContain('aria-busy="true"');
    expect(button).toContain('disabled=""');
  });

  it('error: allows retrying', () => {
    const button = micButton(renderWithVoice(voice('error')));
    expect(button).toContain('aria-label="Grabar mensaje de voz (máx. 60 s)"');
    expect(button).not.toContain('disabled');
  });

  it('unsupported: soft-disabled with the reason', () => {
    const button = micButton(renderWithVoice(voice('unavailable', false)));
    expect(button).toContain('Entrada de voz: Voz local (Wyoming Whisper) no está configurada en el servidor');
    expect(button).toContain('aria-disabled="true"');
  });

  it('voiceDisabled: disables only the mic button while awaiting voice reply', () => {
    const html = renderToStaticMarkup(
      createElement(ChatComposer, {
        draft: '',
        onDraftChange: noop,
        onSubmit: noop,
        onCancel: noop,
        busy: false,
        disabled: false,
        provider: 'ollama',
        onProviderChange: noop,
        providerOptions: [{ value: 'ollama', label: 'ollama' }],
        model: '',
        onModelChange: noop,
        modelOptions: [],
        modelsLoading: false,
        voice: voice('idle'),
        voiceDisabled: true,
        onVoiceToggle: noop,
      }),
    );
    expect(micButton(html)).toContain('disabled=""');
  });
});
