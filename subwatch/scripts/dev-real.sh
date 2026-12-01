#!/usr/bin/env bash
# 本物の Google でログインして、ローカルの画面を動かす（決まりの一覧 C-20。2026-12-01）
#
# 前提：結愛からもらった subwatch-real-local.env を、ダウンロードのフォルダ（~/Downloads/）に置いておく
# 使い方：リポジトリ（SubWatch）をどこに置いていても、次のどちらかで動く
#   cd （自分の SubWatch の場所）/subwatch && bash scripts/dev-real.sh
#   bash （自分の SubWatch の場所）/subwatch/scripts/dev-real.sh
# env ファイルをほかの場所に置いたときは、最後にその場所を付ける：bash scripts/dev-real.sh ~/どこか/subwatch-real-local.env
#
# このスクリプトがすること：
#   1. main を最新にする（main でないとき・変更が残っているときは、何もせずに止まる）。必要なら npm ci
#   2. env ファイルを確かめる（自分だけが読めるようにし、要る値がそろっているかを見る。値は画面に出さない）
#   3. Emulator を使わない設定にして、.next を消してから npm run dev を起動する
#
# ・つなぐ先は本番の Firebase（Authentication と Firestore）。ローカルで登録・削除したものは、本番のサイトにもそのまま出る
# ・Emulator に戻すときは Ctrl+C で止めて rm -rf .next をしてから、いつもの手順（手順書 03 の 4）
# ・env ファイルには鍵（FIREBASE_SERVICE_ACCOUNT_JSON）が入っている。リポジトリの中に置かない。チャットや AI に貼らない
set -euo pipefail

ENV_FILE="${1:-$HOME/Downloads/subwatch-real-local.env}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" # subwatch/（このスクリプトの場所から決める）
REPO_ROOT="$(cd "$APP_DIR/.." && pwd)"                       # SubWatch/

fail() {
  echo "エラー：$1" >&2
  exit 1
}

echo "リポジトリ：$REPO_ROOT"

# ---- 1. main を最新にする ----
git -C "$REPO_ROOT" rev-parse --is-inside-work-tree > /dev/null 2>&1 || fail "$REPO_ROOT は git のリポジトリではありません"
branch="$(git -C "$REPO_ROOT" branch --show-current)"
[ "$branch" = "main" ] || fail "今のブランチは「$branch」です。main で動かします。作業を保存（コミット）してから、git -C \"$REPO_ROOT\" switch main を実行して、もう一度動かしてください"
[ -z "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=no)" ] || fail "main に、コミットしていない変更が残っています。git -C \"$REPO_ROOT\" status で確かめて、片づけてから、もう一度動かしてください"

echo "main を最新にします（git pull）…"
before="$(git -C "$REPO_ROOT" rev-parse HEAD)"
git -C "$REPO_ROOT" pull --ff-only --quiet || fail "git pull に失敗しました（インターネットの接続と、GitHub にログインしているかを確かめてください）"
after="$(git -C "$REPO_ROOT" rev-parse HEAD)"
if [ "$before" = "$after" ]; then
  echo "main はもう最新です（$(git -C "$REPO_ROOT" log -1 --format=%h)）"
else
  echo "main を更新しました（$(git -C "$REPO_ROOT" log -1 --format=%h)）"
fi

# 部品（node_modules）が無いとき・package-lock.json が変わったときは入れ直す
if [ ! -d "$APP_DIR/node_modules" ] || { [ "$before" != "$after" ] && ! git -C "$REPO_ROOT" diff --quiet "$before" "$after" -- subwatch/package-lock.json; }; then
  echo "部品を入れます（npm ci。数分かかることがあります）…"
  (cd "$APP_DIR" && npm ci --no-audit --no-fund)
fi

# ---- 2. env ファイルを確かめる ----
[ -f "$ENV_FILE" ] || fail "$ENV_FILE がありません（結愛からもらった subwatch-real-local.env を、ダウンロードのフォルダに置いてください）"

# リポジトリの中に置いた env ファイルは使わない（間違えてコミットしないように）
case "$(cd "$(dirname "$ENV_FILE")" && pwd)/" in
  "$REPO_ROOT"/*) fail "env ファイルがリポジトリの中にあります。ダウンロードのフォルダなど、リポジトリの外へ移してください" ;;
esac

chmod 600 "$ENV_FILE" # 自分だけが読めるようにする（ダウンロードしたままだと、ほかの利用者も読める）

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

# 規約の版（NEXT_PUBLIC_TERMS_VERSION・NEXT_PUBLIC_PRIVACY_VERSION）も、本番（Vercel）と同じ値を env ファイルに入れる。
# 入っていないと Emulator 用の版（.env.development.local）が使われ、本番の利用者に同意し直しを求め、本番の users の版を書き換えてしまう
for name in NEXT_PUBLIC_FIREBASE_API_KEY NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN NEXT_PUBLIC_FIREBASE_PROJECT_ID NEXT_PUBLIC_FIREBASE_APP_ID \
  NEXT_PUBLIC_TERMS_VERSION NEXT_PUBLIC_PRIVACY_VERSION FIREBASE_SERVICE_ACCOUNT_JSON; do
  value="${!name:-}"
  if [ -z "$value" ] || [[ "$value" == ここに* ]]; then
    fail "$name が入っていません（$ENV_FILE が古いか、壊れています。結愛に作り直してもらってください）"
  fi
done

# ---- 3. 起動する ----
# Emulator の設定（subwatch/.env.development.local）より、こちらを優先させる。空の値で「Emulator を使わない」にする
export NEXT_PUBLIC_USE_AUTH_EMULATOR=false
export FIREBASE_AUTH_EMULATOR_HOST=
export FIRESTORE_EMULATOR_HOST=

cd "$APP_DIR"
rm -rf .next # Emulator 用に作った .next を使わない
echo "本番の Firebase（プロジェクト：$NEXT_PUBLIC_FIREBASE_PROJECT_ID）につないで起動します。http://localhost:3000 を開いてください（止めるときは Ctrl+C）"
echo "注意：ローカルで登録・削除したものは、本番のサイトにもそのまま出ます"
exec npm run dev
