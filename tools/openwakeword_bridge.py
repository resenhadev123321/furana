#!/usr/bin/env python3
"""Ponte entre a Furana e a openWakeWord (dscripka/openWakeWord).

Escuta o microfone com sounddevice, roda a inferência da openWakeWord e
imprime uma linha JSON por evento em stdout:

  {"tipo": "pronto", "modelos": [...], "limiar": 0.5}
  {"tipo": "deteccao", "modelo": "hey_jarvis", "score": 0.83, "em": 1700000000000}
  {"tipo": "erro", "erro": "..."}

Instalação:  pip install openwakeword sounddevice numpy
"""

import argparse
import json
import os
import pathlib
import re
import sys
import time


def preparar_portaudio():
    """Permite usar uma libportaudio do próprio projeto (sem instalar no sistema).

    O sounddevice procura a lib via ctypes.util.find_library, que só enxerga o que
    está registrado no ldconfig; se a Furana trouxe a lib junto (.vendor/portaudio),
    apontamos a busca para ela antes de importar o sounddevice.
    """
    caminho = os.environ.get("FURANA_PORTAUDIO", "").strip()
    if not caminho or not os.path.exists(caminho):
        return
    import ctypes.util

    original = ctypes.util.find_library

    def busca(nome):
        return caminho if nome == "portaudio" else original(nome)

    ctypes.util.find_library = busca


def emitir(obj):
    try:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


def pasta_modelos():
    import openwakeword

    return pathlib.Path(openwakeword.__file__).resolve().parent / "resources" / "models"


def nome_limpo(nome):
    return re.sub(r"_v\d+(\.\d+)*$", "", str(nome))


def listar_modelos():
    try:
        base = pasta_modelos()
        nomes = {nome_limpo(p.name.replace(".onnx", "")) for p in base.glob("*.onnx")}
        nomes -= {"embedding_model", "melspectrogram", "silero_vad"}
        return sorted(nomes)
    except Exception:
        return []


def resolver_caminhos(nomes):
    """Nomes amigáveis -> caminhos dos .onnx (API da openWakeWord 0.4)."""
    base = pasta_modelos()
    caminhos, ausentes = [], []
    for nome in nomes:
        achados = sorted(p for p in base.glob(nome + "*.onnx") if nome_limpo(p.name.replace(".onnx", "")) == nome)
        if achados:
            caminhos.append(str(achados[0]))
        else:
            ausentes.append(nome)
    return caminhos, ausentes


def construir_modelo(nomes):
    """Funciona tanto na API nova (wakeword_models=) quanto na 0.4 (wakeword_model_paths=)."""
    from openwakeword.model import Model

    try:
        return Model(wakeword_models=nomes)  # 0.6+
    except TypeError:
        caminhos, ausentes = resolver_caminhos(nomes)
        if ausentes:
            raise RuntimeError("modelo(s) não encontrado(s): %s" % ", ".join(ausentes))
        return Model(wakeword_model_paths=caminhos)


def main():
    ap = argparse.ArgumentParser(description="Ponte openWakeWord para a Furana")
    ap.add_argument("--modelos", default="hey_jarvis", help="nomes separados por vírgula")
    ap.add_argument("--limiar", type=float, default=0.5, help="0.05 a 0.95")
    ap.add_argument("--framework", default="onnx", choices=["onnx", "tflite"])
    ap.add_argument("--dispositivo", default="", help="índice do microfone (sounddevice)")
    ap.add_argument("--listar", action="store_true", help="lista os modelos pré-treinados e sai")
    args = ap.parse_args()

    if args.listar:
        emitir({"tipo": "modelos", "modelos": listar_modelos()})
        return 0

    try:
        import numpy as np
    except Exception as e:
        emitir({"tipo": "erro", "erro": "numpy não instalado (%s). Instale: pip install numpy" % e})
        return 2

    try:
        from openwakeword.model import Model
    except Exception as e:
        emitir({
            "tipo": "erro",
            "erro": "openWakeWord não instalado (%s). Instale: pip install openwakeword sounddevice" % e,
        })
        return 2

    modelos = [m.strip() for m in args.modelos.split(",") if m.strip()]
    if not modelos:
        modelos = ["hey_jarvis"]
    try:
        modelo = construir_modelo(modelos)
    except Exception as e:
        emitir({"tipo": "erro", "erro": "não consegui carregar os modelos (%s): %s" % (",".join(modelos), e)})
        return 2

    preparar_portaudio()
    try:
        import sounddevice as sd
    except Exception as e:
        emitir({"tipo": "erro", "erro": "sounddevice indisponível (%s). Rode: pip install sounddevice e instale a libportaudio do sistema" % e})
        return 2

    taxa = 16000
    bloco = 1280
    dispositivo = None
    if args.dispositivo not in ("", None):
        try:
            dispositivo = int(args.dispositivo)
        except Exception:
            dispositivo = None

    try:
        stream = sd.RawInputStream(
            samplerate=taxa,
            blocksize=bloco,
            dtype="int16",
            channels=1,
            device=dispositivo,
        )
        stream.start()
    except Exception as e:
        emitir({"tipo": "erro", "erro": "não consegui abrir o microfone: %s" % e})
        return 3

    carregados = [nome_limpo(n) for n in modelo.models.keys()] if hasattr(modelo, "models") else modelos
    emitir({
        "tipo": "pronto",
        "modelos": carregados,
        "limiar": args.limiar,
        "taxa": taxa,
        "framework": args.framework,
    })

    bloqueio = {}
    try:
        while True:
            dados, _overflow = stream.read(bloco)
            audio = np.frombuffer(bytes(dados), dtype=np.int16)
            try:
                previsao = modelo.predict(audio)
            except Exception as e:
                emitir({"tipo": "erro", "erro": "falha na inferência: %s" % e})
                break
            agora = time.time()
            for nome, nota in (previsao or {}).items():
                try:
                    nota = float(nota)
                except Exception:
                    continue
                if nota < args.limiar:
                    continue
                if agora - bloqueio.get(nome, 0.0) < 2.0:
                    continue
                bloqueio[nome] = agora
                emitir({
                    "tipo": "deteccao",
                    "modelo": nome_limpo(nome),
                    "score": round(nota, 3),
                    "em": int(agora * 1000),
                })
    except KeyboardInterrupt:
        pass
    finally:
        try:
            stream.stop()
            stream.close()
        except Exception:
            pass

    emitir({"tipo": "parado"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
