import pathlib, re
root = pathlib.Path('/workspace/unity-race')
tpl = (root/'template.html').read_text()
files = sorted((root/'src').glob('*.js'))
js = "\n\n".join(f.read_text() for f in files)
out = tpl.replace('/*__GAME_JS__*/', js)
(root/'dist').mkdir(exist_ok=True)
(root/'dist'/'index.html').write_text(out)
print('files:', [f.name for f in files], 'bytes:', len(out))
