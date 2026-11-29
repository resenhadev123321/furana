#!/usr/bin/env python3
"""Treina um verificador customizado da openWakeWord com as amostras gravadas pela Furana.

Uso:
  python3 tools/treinar_wakeword.py [--modelo-base hey_jarvis] [--saida data/wakeword-models]

Gera:
  - data/wakeword-models/furana.joblib  (verificador treinado)
  - imprime JSON com o resultado em stdout
"""
import argparse
import json
import os
import pathlib
import sys
import shutil

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--modelo-base', default='hey_jarvis')
    ap.add_argument('--saida', default='data/wakeword-models')
    ap.add_argument('--amostras', default='data/wakeword-samples')
    args = ap.parse_args()

    raiz = pathlib.Path(__file__).resolve().parent.parent
    amostras = raiz / args.amostras
    saida = raiz / args.saida
    saida.mkdir(parents=True, exist_ok=True)

    positivos = [p for p in amostras.glob('*.wav')]
    if len(positivos) < 3:
        print(json.dumps({'ok': False, 'erro': f'Precisa de pelo menos 3 amostras WAV (encontradas: {len(positivos)}). Grave mais amostras dizendo "Furana".'}))
        return

    # Gera amostras negativas (silêncio + ruído) para o verificador
    neg_dir = saida / 'negativos'
    neg_dir.mkdir(exist_ok=True)
    # Limpa negativos antigos
    for f in neg_dir.glob('*.wav'):
        f.unlink()

    import numpy as np
    from scipy.io.wavfile import write as wav_write

    # Gera 20 amostras de silêncio + ruído branco (16kHz, 16-bit, 1.5s)
    sr = 16000
    dur = 1.5
    n = int(sr * dur)
    for i in range(20):
        if i < 10:
            # silêncio com leve ruído
            sig = (np.random.randn(n) * 50).astype('int16')
        else:
            # ruído branco mais forte
            sig = (np.random.randn(n) * 2000).astype('int16')
        wav_write(str(neg_dir / f'neg_{i:03d}.wav'), sr, sig)

    pos_dir = saida / 'positivos'
    pos_dir.mkdir(exist_ok=True)
    for f in pos_dir.glob('*.wav'):
        f.unlink()
    for p in positivos:
        shutil.copy2(p, pos_dir / p.name)

    import openwakeword
    base_models = [m for m in (openwakeword.models or [])]
    base = pathlib.Path(openwakeword.__file__).resolve().parent / 'resources' / 'models'
    achados = sorted(base.glob(args.modelo_base + '*.onnx'))
    if achados:
        modelo_path = str(achados[0])
    else:
        modelo_path = args.modelo_base  # deixa openWakeWord resolver

    out_model = str(saida / 'furana_verifier.joblib')
    try:
        positive_files = sorted(str(p) for p in pos_dir.glob('*.wav'))
        negative_files = sorted(str(p) for p in neg_dir.glob('*.wav'))
        try:
            openwakeword.train_custom_verifier(
                positive_reference_clips=positive_files,
                negative_reference_clips=negative_files,
                output_path=out_model,
                model_name=modelo_path,
            )
        except ValueError as e:
            if 'positive features' in str(e).lower() or 'positive reference' in str(e).lower():
                print(json.dumps({'ok': False, 'erro': 'As amostras gravadas não contêm a frase do modelo base ("' + args.modelo_base + '"). Grave amostras dizendo a frase do modelo selecionado, ou escolha outro modelo base. As amostras devem ser fala real (não silêncio).'}))
                return
            raise
        print(json.dumps({'ok': True, 'modelo': out_model, 'positivos': len(positivos), 'negativos': 20, 'base': args.modelo_base}))
    except Exception as e:
        print(json.dumps({'ok': False, 'erro': str(e)}))

if __name__ == '__main__':
    main()
