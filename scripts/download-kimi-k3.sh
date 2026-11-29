#!/usr/bin/env bash
# Baixa o checkpoint do Kimi K3 para uso local com a Furana.
# Atenção: o checkpoint completo tem ~1.5 TB. Use --preset para um subconjunto.
set -euo pipefail

MODEL_DIR="${1:-./models/kimi-k3}"
TRUNK_DIR="${2:-./models/kimi-k3-trunk}"

echo "Modelo será salvo em: $MODEL_DIR"
echo "Trunk será salvo em: $TRUNK_DIR"
echo ""
echo "Para baixar o checkpoint completo, use o script do repositório kimi-k3-in-c:"
echo "  cd kimi-k3-in-c && bash scripts/download-model.sh $MODEL_DIR"
echo ""
echo "Após o download, defina as variáveis de ambiente (opcional):"
echo "  export KIMI_K3_MODEL_DIR=$MODEL_DIR"
echo "  export KIMI_K3_TRUNK_DIR=$TRUNK_DIR"