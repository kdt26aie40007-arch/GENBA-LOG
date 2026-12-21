#!/usr/bin/env python3
"""GENBA LOG：デモ版の index.html から、共有版の db.html を作る。

使い方（このファイルがあるフォルダで）:
    python3 make-db.py ../GENBA-LOG/index.html db.html

index.html を直したら、これを実行して db.html を作り直す。手で db.html を直さないこと。
やること（共有版で index.html とちがうところ）:
  1. <head>：manifest のリンクを外す・題名を「共有版」にする・supabase-js（版を決めて）と db-sync.js を、アプリ本体より先に読み込む
  2. アプリ本体の localStorage を、すべて GLS に置き換える（Object.keys(localStorage) は GLS.keys()）
  3. サービスワーカー（sw.js）を登録しない
どれかが見つからないとき（index.html の形が変わったとき）は、db.html を作らずに止まる。
"""
import re
import sys

SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1'   # 版を決めておく（勝手に変わらないように）


def fail(msg):
    sys.exit('作れませんでした：' + msg + '\n（index.html の形が変わったかもしれません。make-db.py を直してください）')


def one(s, old, new, what):
    n = s.count(old)
    if n != 1:
        fail(f'{what} が {n} か所あります（1か所のはず）')
    return s.replace(old, new)


def build(src):
    s = src
    # 1. <head>
    s = one(s, '<link rel="manifest" href="manifest.webmanifest">\n', '', 'manifest のリンク')
    m = re.findall(r'<title>[^<]*</title>', s)
    if len(m) != 1:
        fail(f'<title> が {len(m)} か所あります')
    s = s.replace(m[0], '<title>GENBA LOG 共有版</title>\n'
                 '<!-- 共有版：記録を Supabase に保存して複数の端末で共有（db-sync.js）。アプリ本体より先に読み込む。'
                 'このファイルは make-db.py で index.html から作る。手で直さないこと -->\n'
                 f'<script src="{SUPABASE_JS}"></script>\n'
                 '<script src="db-sync.js"></script>')
    # 2. localStorage → GLS
    s, nk = re.subn(r'Object\.keys\(localStorage\)', 'GLS.keys()', s)
    n = s.count('localStorage')
    if n == 0:
        fail('localStorage が1か所もありません')
    s = s.replace('localStorage', 'GLS')
    # 3. サービスワーカーを使わない
    s = one(s, "const pwaOk = 'serviceWorker' in navigator",
            "const pwaOk = false && 'serviceWorker' in navigator   /* 共有版はオフライン保存の仕組み（sw.js）を使わない */",
            'サービスワーカーの登録')
    if 'rel="manifest"' in s:
        fail('manifest のリンクがまだ残っています')
    return s, nk + n


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src = open(sys.argv[1], encoding='utf-8').read()
    out, n = build(src)
    with open(sys.argv[2], 'w', encoding='utf-8', newline='') as f:
        f.write(out)
    print(f'{sys.argv[2]} を作りました（localStorage → GLS：{n} か所）')


if __name__ == '__main__':
    main()
