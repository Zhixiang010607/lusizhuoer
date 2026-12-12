"""Prepare a network-blocked native QA copy, never change a production client."""
from pathlib import Path
import json, shutil, subprocess, sys
root=Path(__file__).resolve().parents[1]
target=(root/(sys.argv[1] if len(sys.argv)>1 else '.codex-private/distributor-native-qa')).resolve()
private=(root/'.codex-private').resolve()
if not target.is_relative_to(private) or target==private:
    raise SystemExit('QA output must be a child of .codex-private')
if target.exists() and any(target.iterdir()) and not (target/'QA-NETWORK-BLOCKED').exists():
    raise SystemExit('Refusing to overwrite a directory without the QA sentinel')
target.mkdir(parents=True,exist_ok=True)
source=root/'miniprogram-app/miniprogram';dest=target/'miniprogram'
files=subprocess.check_output(['git','ls-files','-z','miniprogram-app/miniprogram'],cwd=root).decode().split('\0')
skip={'app.js','services/api.js','services/session.js','services/cloudbase.js'}
for name in files:
    if not name: continue
    file=root/name;relative=file.relative_to(source)
    if str(relative) in skip or not file.is_file(): continue
    output=dest/relative;output.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(file,output)
for name in ['api.js','session.js','cloudbase.js']:
    output=dest/'services'/name;output.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(root/'tests/fixtures/distributor-native'/name,output)
(dest/'app.js').write_text("App({globalData:{qaFixtureName:'distributor-isolated',customerPhotoQA:true,qaRole:'hq',qaHasPhoto:false,qaCalls:[],qaErrors:[]},onError(e){this.globalData.qaErrors.push(String(e));},onUnhandledRejection(e){this.globalData.qaErrors.push(String(e.reason));}});\n")
app=json.loads((source/'app.json').read_text());app['pages'].insert(0,'pages/qa-start/index');(dest/'app.json').write_text(json.dumps(app,ensure_ascii=False,indent=2))
entry=dest/'pages/qa-start';entry.mkdir(parents=True,exist_ok=True)
for name,value in [('index.js','Page({});\n'),('index.wxml','<view>隔离界面验收</view>\n'),('index.wxss',''),('index.json','{}\n')]: (entry/name).write_text(value)
config={'appid':json.loads((root/'miniprogram-app/project.config.json').read_text())['appid'],'projectname':'distributor-isolated-qa','compileType':'miniprogram','miniprogramRoot':'miniprogram/','setting':{'es6':True,'enhance':True,'postcss':True,'minified':False,'urlCheck':True}}
(target/'project.config.json').write_text(json.dumps(config,ensure_ascii=False,indent=2));(target/'QA-NETWORK-BLOCKED').write_text('Synthetic distributor fixtures; Auth and business APIs blocked. Never upload.\n')
print(target)
