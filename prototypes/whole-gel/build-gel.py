from pathlib import Path
import sys
import json
b=Path(__file__).resolve().parent
repo=b.parents[1]
out=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else repo/'Preview'
out.mkdir(exist_ok=True,parents=True)
html=(b/'record-shell.html').read_text(encoding='utf-8')
js=(b/'gel-studio.js').read_text(encoding='utf-8').replace('/*READERS*/',(repo/'scripts/wb_tiff.js').read_text(encoding='utf-8')+'\n'+(b/'image-reader.js').read_text(encoding='utf-8').replace('\\r\\n','\\x0d\\x0a').replace('\\x1a\\n','\\x1a\\x0a'))
js=js.replace('/*ARCHIVE*/',(b/'reference-records.js').read_text(encoding='utf-8'))
header=' '.join((b/'report-head.html').read_text(encoding='utf-8').splitlines())
js=js.replace('/*VIEW*/','const reportHead='+json.dumps(header,ensure_ascii=False).replace(chr(92)+chr(34),chr(92)+'x22')+';'+(b/'archive-view.js').read_text(encoding='utf-8'))
css=(b/'gel-studio.css').read_text(encoding='utf-8')
html=html.replace('/*GEL_CSS*/',css).replace('/*GEL_JS*/',js)
html=html.replace('note-session','gel-review-session')
assert not any(k in html for k in ['/*VIEW*/','/*GEL_', '/*ARCHIVE*/', '/*READERS*/', '\\n', '\\"'])
(out/'labnote-gel-review.html').write_text(html,encoding='utf-8')
# Local software edition for working with the user's own files. No hosted state or runtime.
offline=html.replace('window.openai','undefined')
offline=offline[:offline.index('  function save(){')]+'  function save(){clearTimeout(deferred)}\n'+offline[offline.index('  const progress=()=>'):]
offline=offline.replace('from(undefined?.widgetState)','initial()').replace('gelStudio.applyMemo(undefined?.widgetState?.privateContent?.editor || undefined?.widgetState?.editor);','')
head="""<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>LabNote · DNA 整胶记录</title>
<style>html{color-scheme:light dark}body{margin:0;background:light-dark(#f3f6f8,#101a20)}#gel-review-session{max-width:1390px;margin:auto}button,select,input[type=checkbox]{cursor:pointer}</style>
</head><body>
"""
(out/'LabNote-Gel-Record.html').write_text(head+offline+'\n</body></html>\n',encoding='utf-8')
