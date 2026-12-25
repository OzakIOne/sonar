import { EQUALIZER_FREQUENCIES, EQUALIZER_Q, type EqualizerState } from "./equalizer.ts";

export interface AudioDeck {
  readonly element: HTMLAudioElement;
  sourceUrl: string | undefined;
  trackId: string | null;
  ready: boolean;
  sourceNode: MediaElementAudioSourceNode | undefined;
  deckGain: GainNode | undefined;
}

export interface PlayerDspGraph {
  readonly context: () => AudioContext | undefined;
  readonly isRunning: () => boolean;
  readonly hasMasterGain: () => boolean;
  readonly unlock: () => void;
  readonly connectDeck: (deck: AudioDeck, hasOtherConnectedDeck: boolean) => boolean;
  readonly resume: () => void;
  readonly applyEqualizer: (equalizer: EqualizerState) => void;
  readonly setMasterGain: (value: number) => void;
  readonly setDeckGain: (deck: AudioDeck, value: number) => void;
}

export const createPlayerDspGraph = (): PlayerDspGraph => {
  let audioContext: AudioContext | undefined;
  let eqFilters: ReadonlyArray<BiquadFilterNode> = [];
  let dspInput: AudioNode | undefined;
  let gainNode: GainNode | undefined;

  const ensureAudioContext = (): AudioContext | undefined => {
    if (audioContext !== undefined) return audioContext;
    if (typeof AudioContext === "undefined") return undefined;
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      const masterGain = context.createGain();
      let input: AudioNode = masterGain;
      const filters: Array<BiquadFilterNode> = [];
      if ("createBiquadFilter" in context) {
        for (const frequency of EQUALIZER_FREQUENCIES) {
          const filter = context.createBiquadFilter();
          filter.type = "peaking";
          filter.frequency.value = frequency;
          filter.Q.value = EQUALIZER_Q;
          filter.gain.value = 0;
          filters.push(filter);
        }
        for (let index = 0; index < filters.length; index += 1) {
          const current = filters[index];
          const next = filters[index + 1];
          if (current === undefined) continue;
          current.connect(next ?? masterGain);
        }
        input = filters[0] ?? masterGain;
      }
      masterGain.connect(context.destination);
      audioContext = context;
      eqFilters = filters;
      dspInput = input;
      gainNode = masterGain;
      return context;
    } catch {
      void context?.close().catch(() => undefined);
      return undefined;
    }
  };

  return {
    context: () => audioContext,
    isRunning: () => audioContext?.state === "running",
    hasMasterGain: () => gainNode !== undefined,
    unlock: () => {
      const context = ensureAudioContext();
      if (context?.state === "suspended") {
        void context.resume().catch(() => undefined);
      }
    },
    connectDeck: (deck, hasOtherConnectedDeck) => {
      if (deck.deckGain !== undefined) return true;
      const context = ensureAudioContext();
      if (context === undefined || dspInput === undefined) return false;
      try {
        const deckGain = context.createGain();
        deckGain.gain.value = 1;
        const mediaSource = deck.sourceNode ?? context.createMediaElementSource(deck.element);
        deck.sourceNode = mediaSource;
        mediaSource.connect(deckGain);
        deckGain.connect(dspInput);
        deck.deckGain = deckGain;
        return true;
      } catch {
        // Closing a context after createMediaElementSource succeeded permanently silences deck.element.
        if (!hasOtherConnectedDeck && deck.sourceNode === undefined) {
          const failedContext = audioContext;
          audioContext = undefined;
          eqFilters = [];
          dspInput = undefined;
          gainNode = undefined;
          void failedContext?.close().catch(() => undefined);
        }
        return false;
      }
    },
    resume: () => {
      if (audioContext?.state === "suspended") {
        void audioContext.resume().catch(() => undefined);
      }
    },
    applyEqualizer: (equalizer) => {
      for (let index = 0; index < eqFilters.length; index += 1) {
        const filter = eqFilters[index];
        if (filter === undefined) continue;
        filter.gain.value = equalizer.enabled ? (equalizer.bands[index] ?? 0) : 0;
      }
    },
    setMasterGain: (value) => {
      if (gainNode !== undefined) gainNode.gain.value = value;
    },
    setDeckGain: (deck, value) => {
      const param = deck.deckGain?.gain;
      if (param === undefined) return;
      if ("cancelScheduledValues" in param && audioContext !== undefined) {
        param.cancelScheduledValues(audioContext.currentTime);
      }
      param.value = value;
    },
  };
};
