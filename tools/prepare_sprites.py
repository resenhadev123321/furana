#!/usr/bin/env python3
"""Prepara os sprites da Furana.
Lê a pasta com os 24 PNGs numerados (01_neutra.png ... 24_vitoriosa.png), limpa pontinhos soltos,
recorta todos na MESMA caixa (o rosto não "pula" ao trocar de expressão), reduz para 1024 px de altura
e otimiza (256 cores com transparência). O nome do arquivo de saída é a emoção sem número nem acento.

uso: python tools/prepare_sprites.py pasta_entrada [pasta_saida]     (requer pillow numpy scipy)"""
import sys, os, re, glob, unicodedata
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ALTURA = 1024


def chave(caminho):  # "21_sarcástica.png" -> "sarcastica"
    base = re.sub(r"^\d+_", "", os.path.splitext(os.path.basename(caminho))[0])
    return unicodedata.normalize("NFD", base).encode("ascii", "ignore").decode().lower()


def limpa(im):
    a = np.asarray(im.convert("RGBA")).copy()
    al = a[:, :, 3]
    al[al >= 250] = 255  # a arte original tem alfa máximo 254: normaliza
    lab, n = ndi.label(al > 8, structure=np.ones((3, 3)))
    if n:
        for i in np.where(ndi.sum(al > 8, lab, range(1, n + 1)) < 200)[0]:
            al[lab == i + 1] = 0  # poeira (os brilhos e corações são bem maiores que isso)
    return Image.fromarray(a, "RGBA")


if __name__ == "__main__":
    src = sys.argv[1]
    dst = sys.argv[2] if len(sys.argv) > 2 else "public/sprites"
    arquivos = sorted(glob.glob(os.path.join(src, "*.png")))
    assert arquivos, "nenhum PNG em " + src
    ims = [limpa(Image.open(f)) for f in arquivos]
    uniao = np.max([np.asarray(im)[:, :, 3] > 8 for im in ims], axis=0)
    ys, xs = np.where(uniao)
    caixa = (max(xs.min() - 6, 0), max(ys.min() - 6, 0), min(xs.max() + 7, ims[0].width), min(ys.max() + 7, ims[0].height))
    larg = round((caixa[2] - caixa[0]) * ALTURA / (caixa[3] - caixa[1]))
    os.makedirs(dst, exist_ok=True)
    total = 0
    for f, im in zip(arquivos, ims):
        pequeno = im.crop(caixa).resize((larg, ALTURA), Image.LANCZOS)  # RGBA: o Pillow pré-multiplica o alfa (sem franja)
        saida = os.path.join(dst, chave(f) + ".png")
        pequeno.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).save(saida, optimize=True)
        total += os.path.getsize(saida)
    print(len(ims), "sprites ->", dst, "|", larg, "x", ALTURA, "|", round(total / 1e6, 1), "MB")
