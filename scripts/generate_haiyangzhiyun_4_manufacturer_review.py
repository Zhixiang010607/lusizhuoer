#!/usr/bin/env python3
"""Independent Ocean review document; preserves all existing BLE documents."""
import json
from pathlib import Path
from xml.sax.saxutils import escape
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Table, TableStyle, PageBreak, Spacer
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'output/pdf/海洋之韵_4项目与开机指令_厂家确认稿_V0.1.pdf'
DATA=json.loads((ROOT/'docs/ble/2026-12-03-haiyangzhiyun-4-projects.json').read_text())
pdfmetrics.registerFont(TTFont('OCEAN-CN','/System/Library/Fonts/Supplemental/Arial Unicode.ttf'))
INK=colors.HexColor('#382e22');GOLD=colors.HexColor('#80602d');LINE=colors.HexColor('#d8c5a5');PALE=colors.HexColor('#f6eedf')
ST={k:ParagraphStyle(k,fontName='OCEAN-CN',fontSize=size,leading=leading,textColor=INK,spaceAfter=after,wordWrap='CJK') for k,size,leading,after in [('title',21,30,12),('h',14,21,8),('p',11,17,8),('small',9.5,15,7)]}
ST['h'].textColor=GOLD
ST['code']=ParagraphStyle('code',fontName='Courier',fontSize=9.2,leading=14,textColor=INK,spaceAfter=8,backColor=PALE,borderPadding=7)
def p(s,k='p'):return Paragraph(escape(s).replace('\n','<br/>'),ST[k])
def table(rows,widths):
 t=Table([[p(str(c),'small') for c in r] for r in rows],colWidths=widths,repeatRows=1)
 t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),PALE),('GRID',(0,0),(-1,-1),.5,LINE),('VALIGN',(0,0),(-1,-1),'MIDDLE'),('TOPPADDING',(0,0),(-1,-1),6),('BOTTOMPADDING',(0,0),(-1,-1),6),('LEFTPADDING',(0,0),(-1,-1),9),('RIGHTPADDING',(0,0),(-1,-1),9)]));return t
def footer(c,doc):
 c.setStrokeColor(LINE);c.line(42,40,A4[0]-42,40);c.setFont('OCEAN-CN',9);c.setFillColor(GOLD);c.drawString(42,25,'海洋之韵 / 厂家确认稿 V0.1 / 2026-12-03');c.drawRightString(A4[0]-42,25,f'{doc.page} / 2')
story=[p('海洋之韵\n4项目与开机指令','title'),p('厂家确认稿 V0.1 - 新开机指令尚未启用','h'),p('四个项目共用设备类型haiyangzhiyun，编号由服务端完整项目名称对应，不新增模式字段。原海洋项目目录替换与设备协议启用分别验收。'),table([['编号 / 拟用开机码c','项目名称']]+[[x['command'],x['name']] for x in DATA['projects']],[145,366]),Spacer(1,12),p('沿用现有报文，仅拟替换海洋授权的c','h'),p('q仍表示步骤：1读取、2授权、3补查。c拟为整数1—4；u仍是核销次数，不得以模式编号代替次数。不增加m或mode字段。'),p('读取设备信息','h'),p('{"q":1}\n{"q":1,"c":"i","s":1,\n"n":"00112233445566778899aabbccddeeff"}','code'),p('开机示例：肌肉抗衰，核销2次','h'),p('{"q":2,"c":1,"u":2,"e":1700000030,\n"x":"41638537597196183052aecgeigdifkh"}','code'),p('e必须取本次真实服务端授权的到期Unix秒。示例时间已过期，只用于说明格式，不能直接开机。','small'),p('真实启动成功：{"q":2,"o":1,"s":2}；失败示例：{"q":2,"o":0,"e":1001}。1001沿用原签名校验错误码。','small'),PageBreak(),p('固定通信与验收','title'),table([['项目','要求'],['设备类型','haiyangzhiyun'],['设备编号 / 广播','LA + 12位大写十六进制 / LA- + 编号末6位'],['Service / Write / Notify','FFE0 / FFE1 / FFE1'],['组帧与分片','UTF-8 JSON + LF；每片最多20字节，顺序写入，无固定片间延时'],['读取信息','5秒无完整响应，仅补发一次相同q=1，总窗口10秒'],['开机授权','不自动重发；回执最多等10秒，缺失后q=3补查最多10秒']],[115,396]),Spacer(1,12),p('补查真实工作状态','h'),p('{"q":3}\n{"q":3,"s":2}','code'),p('待机须返回s=1；只有已验证授权且真实启动对应模式才返回s=2，不能伪报工作状态。'),p('凯撒校验保持原样','h'),p('将32位十六进制nonce转为小写。零基位置index的偏移为(4 × (index + 1)) mod 7；数字在0—9内循环，小写字母在a—z内循环，逐字比较计算结果x。二维码六位code不参与计算。'),p('n = 00112233445566778899aabbccddeeff\nx = 41638537597196183052aecgeigdifkh','code'),p('设备与厂家确认','h'),p('先核验当前nonce、x、次数u与到期时间e，再检查c为1—4的整数，随后启动对应模式。非法、缺失或不支持的c明确拒绝，不能回退通用模式。重复授权不得重复启动或累计服务。'),p('厂家须确认：四项编号映射、c的整数类型、非法c错误码、旧c="a"的兼容处理、固件版本，以及四项逐条实体联调结果。'),p('保护与启用边界','h'),p('魔法柔肤及露思康辰原代码、配置、算法、报文、PDF和生成器保持不变。厂家确认与联调前，当前软件继续使用原授权；目录替换不代表新指令已上线。','small')]
OUT.parent.mkdir(parents=True,exist_ok=True)
SimpleDocTemplate(str(OUT),pagesize=A4,leftMargin=42,rightMargin=42,topMargin=43,bottomMargin=55,title='海洋之韵4项目与开机指令 - 厂家确认稿 V0.1',author='广州露思卓儿科技有限公司').build(story,onFirstPage=footer,onLaterPages=footer)
print(OUT)
