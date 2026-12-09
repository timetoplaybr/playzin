#!/bin/sh
#
# Fecha uma versão do jogo: calcula a próxima versão, valida o build, sobe a
# versão no package.json (e no package-lock.json e no public/playzin.json),
# faz o commit dela, cria a tag anotada com o changelog e publica.
#
# A fonte da verdade da versão é o "version" do package.json: o menu inicial
# mostra ela (via __APP_VERSION__, no vite.config.ts) e o Playzin copia ela para
# o cartucho a cada build. A tag vX.Y.Z marca o commit daquela versão.
#
# Uso:
#   ./release.sh                      # mostra a versão atual e as opções
#   ./release.sh minor                # v0.1.0 -> v0.2.0
#   ./release.sh v1.0.0               # versão explícita
#   ./release.sh patch --dry-run      # ensaia sem criar nada
#   ./release.sh patch --skip-checks  # pula o build (evite)
#   ./release.sh patch --no-push      # cria commit e tag locais, não publica
#   ./release.sh patch --yes          # não pergunta antes de criar
set -e

cd "$(dirname "$0")"

BUMP=""
DRY_RUN=0
SKIP_CHECKS=0
PUSH=1
ASSUME_YES=0

for arg in "$@"; do
  case "$arg" in
    major | minor | patch) BUMP="$arg" ;;
    v[0-9]*) BUMP="$arg" ;;
    --dry-run) DRY_RUN=1 ;;
    --skip-checks) SKIP_CHECKS=1 ;;
    --no-push) PUSH=0 ;;
    --yes | -y) ASSUME_YES=1 ;;
    *)
      echo "Argumento desconhecido: $arg" >&2
      exit 1
      ;;
  esac
done

abortar() {
  echo "Erro: $1" >&2
  exit 1
}

command -v node >/dev/null 2>&1 || abortar "node não encontrado no PATH."

# --- Versão atual -----------------------------------------------------------
# A do package.json (sem o "v"). A última tag vX.Y.Z (se houver) é o ponto de
# partida do changelog; sem tag nenhuma, o changelog é o histórico inteiro.
ATUAL="v$(node -p "require('./package.json').version")"
ULTIMA_TAG=$(git tag --list 'v[0-9]*' --sort=-v:refname | head -1)

NUMEROS=${ATUAL#v}
MAJOR=$(echo "$NUMEROS" | cut -d. -f1)
MINOR=$(echo "$NUMEROS" | cut -d. -f2)
PATCH=$(echo "$NUMEROS" | cut -d. -f3)
[ -n "$MINOR" ] || MINOR=0
[ -n "$PATCH" ] || PATCH=0

proxima() {
  case "$1" in
    major) echo "v$((MAJOR + 1)).0.0" ;;
    minor) echo "v$MAJOR.$((MINOR + 1)).0" ;;
    patch) echo "v$MAJOR.$MINOR.$((PATCH + 1))" ;;
    *) echo "$1" ;;
  esac
}

if [ -n "$ULTIMA_TAG" ]; then
  COMMITS=$(git rev-list "$ULTIMA_TAG"..HEAD --count)
  DESDE="desde $ULTIMA_TAG"
else
  COMMITS=$(git rev-list HEAD --count)
  DESDE="sem nenhuma tag ainda"
fi

if [ -z "$BUMP" ]; then
  echo "Versão atual: $ATUAL ($COMMITS commit(s) $DESDE)"
  echo
  echo "Uso: ./release.sh <major|minor|patch|vX.Y.Z> [--dry-run] [--skip-checks] [--no-push] [--yes]"
  echo
  echo "  major -> $(proxima major)   (mudança grande: jogo novo, save incompatível)"
  echo "  minor -> $(proxima minor)   (novidade: fase, roupa, modo, tela)"
  echo "  patch -> $(proxima patch)   (correção ou ajuste)"
  if [ -z "$ULTIMA_TAG" ]; then
    echo
    echo "  Primeira versão? ./release.sh $ATUAL  marca a versão atual sem mudar o número."
  fi
  exit 0
fi

NOVA=$(proxima "$BUMP")
NOVA_NUM=${NOVA#v}

# --- Guardas ----------------------------------------------------------------
echo "$NOVA" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' ||
  abortar "versão '$NOVA' fora do padrão vX.Y.Z."

BRANCH=$(git rev-parse --abbrev-ref HEAD)
[ "$BRANCH" = "main" ] || abortar "você está em '$BRANCH'. Versão se fecha na main."

[ -z "$(git status --porcelain)" ] ||
  abortar "há alterações não commitadas. A versão apontaria para um commit que não contém o que você está vendo."

! git rev-parse -q --verify "refs/tags/$NOVA" >/dev/null ||
  abortar "a tag $NOVA já existe."

[ "$COMMITS" -gt 0 ] || abortar "nenhum commit novo $DESDE. Não há o que versionar."

# Só dá para "repetir" o número do package.json quando ele ainda não foi marcado
# (a primeira versão); depois, a versão tem de andar para a frente.
MAIOR=$(printf '%s\n%s\n' "$NUMEROS" "$NOVA_NUM" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)
[ "$MAIOR" = "$NOVA_NUM" ] || abortar "$NOVA é menor que a versão atual ($ATUAL)."

# --- Verificações -----------------------------------------------------------
# O build roda o typecheck (tsc -b) e o vite; reprova erro de tipo, import
# quebrado e erro de sintaxe. O Playzin (../playzin) precisa estar compilado.
if [ "$SKIP_CHECKS" -eq 0 ]; then
  [ -d node_modules ] || abortar "node_modules ausente. Rode: npm ci"

  echo "==> Build (typecheck + vite)"
  npm run build >/dev/null

  echo "Verificações ok."
else
  echo "Verificações puladas (--skip-checks)."
fi

# --- Changelog --------------------------------------------------------------
if [ -n "$ULTIMA_TAG" ]; then
  CHANGELOG=$(git log --no-merges --pretty=format:'- %s' "$ULTIMA_TAG"..HEAD)
else
  CHANGELOG=$(git log --no-merges --pretty=format:'- %s')
fi

echo
echo "$ATUAL -> $NOVA"
echo
echo "$CHANGELOG"
echo

if [ "$DRY_RUN" -eq 1 ]; then
  echo "(--dry-run: nada foi criado nem publicado)"
  exit 0
fi

if [ "$ASSUME_YES" -eq 0 ]; then
  if [ -t 0 ]; then
    printf "Criar e publicar a versão %s? [s/N] " "$NOVA"
    read -r RESPOSTA
    case "$RESPOSTA" in
      s | S | sim | y | Y) ;;
      *)
        echo "Cancelado."
        exit 0
        ;;
    esac
  else
    abortar "sem terminal para confirmar. Use --yes para rodar sem interação."
  fi
fi

# --- Versão nos arquivos ----------------------------------------------------
# package.json + package-lock.json (npm) e o manifesto do cartucho (o Playzin
# também sincroniza ele no build, mas assim o commit já sai certo).
if [ "$NOVA" != "$ATUAL" ]; then
  npm version "$NOVA_NUM" --no-git-tag-version >/dev/null
  node -e "
    const fs = require('fs');
    const f = 'public/playzin.json';
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    m.version = process.argv[1];
    fs.writeFileSync(f, JSON.stringify(m, null, 2) + '\n');
  " "$NOVA_NUM"
  git add package.json package-lock.json public/playzin.json
  git commit -q -m "chore: versão $NOVA"
  echo "Versão $NOVA gravada no package.json (commit $(git rev-parse --short HEAD))."
fi

# --- Tag --------------------------------------------------------------------
# Anotada, e não leve: guarda autor, data e o changelog no próprio objeto,
# que é o que `git show $NOVA` devolve depois.
git tag -a "$NOVA" -m "$NOVA" -m "$CHANGELOG"
echo "Tag $NOVA criada."

if [ "$PUSH" -eq 1 ]; then
  git push origin main "$NOVA"
  echo "Versão publicada."
else
  echo "Não publicada (--no-push). Para publicar: git push origin main $NOVA"
fi

echo
echo "Próximo passo: gravar o cartucho com a versão nova"
echo "  npm run cartucho                               # console de desenvolvimento"
echo "  npm run cartucho:pendrive -- <pasta do pendrive>"
