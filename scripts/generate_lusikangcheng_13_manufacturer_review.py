#!/usr/bin/env python3
"""Independent manufacturer review artifact. Never imports or overwrites old generators."""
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
OUT=ROOT/'output/pdf/露思康辰_13项目与开机指令_厂家确认稿_V0.1.pdf'
DATA=json.loads((ROOT/'docs/ble/2026-12-03-lusikangcheng-13-projects.json').read_text())
pdfmetrics.registerFont(TTFont('LSKC-CN','/System/Library/Fonts/Supplemental/Arial Unicode.ttf'))
INK=colors.HexColor('#382e22'); GOLD=colors.HexColor('#80602d'); LINE=colors.HexColor('#d8c5a5'); PALE=colors.HexColor('#f6eedf')
ST={
 'title':ParagraphStyle('title',fontName='LSKC-CN',fontSize=21,leading=30,textColor=INK,spaceAfter=12),
 'h':ParagraphStyle('h',fontName='LSKC-CN',fontSize=14,leading=21,textColor=GOLD,spaceBefore=12,spaceAfter=7),
 'p':ParagraphStyle('p',fontName='LSKC-CN',fontSize=11,leading=17,textColor=INK,spaceAfter=8,wordWrap='CJK'),
 'small':ParagraphStyle('small',fontName='LSKC-CN',fontSize=9.5,leading=15,textColor=INK,spaceAfter=7,wordWrap='CJK'),
 'code':ParagraphStyle('code',fontName='Courier',fontSize=9.2,leading=14,textColor=INK,spaceAfter=8,backColor=PALE,borderPadding=7),
}
def p(s,kind='p'): return Paragraph(escape(s).replace('\n','<br/>'),ST[kind])
def table(rows,widths):
 t=Table([[p(str(c),'small') for c in r] for r in rows],colWidths=widths,repeatRows=1)
 t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),PALE),('GRID',(0,0),(-1,-1),.5,LINE),('VALIGN',(0,0),(-1,-1),'MIDDLE'),('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5),('LEFTPADDING',(0,0),(-1,-1),9),('RIGHTPADDING',(0,0),(-1,-1),9)]))
 return t
def footer(c,doc):
 c.setStrokeColor(LINE);c.line(42,40,A4[0]-42,40);c.setFont('LSKC-CN',9);c.setFillColor(GOLD)
 c.drawString(42,25,'露思康辰 / 厂家确认稿 V0.1 / 2026-12-03')
 c.drawRightString(A4[0]-42,25,f'{doc.page} / 3')
story=[p('露思康辰\n13项目与开机指令','title'),p('厂家确认稿 V0.1 - 新开机指令尚未启用','h'),
 p('13个业务项目共用设备类型 lusikangcheng。名称去掉“系统”二字，第13项为综合养护。编号来自项目名称对应表，不新增模式字段或设备类型。'),
 table([['编号 / 拟用开机码 c','项目名称']]+[[x['command'],x['name']] for x in DATA['projects']],[145,366]),
 Spacer(1,8),p('保护范围','h'),p('本稿仅供露思康辰13项扩展确认。魔法柔肤的原代码、配置、算法、报文、数据、PDF及生成器全部保持原样。项目目录变更与机器协议启用分别验收。','small'),
 PageBreak(),p('完整收发报文','title'),
 p('沿用现有字段，拟仅替换露思康辰的 c','h'),
 p('q仍表示交互步骤：1读取、2授权、3补查。c在露思康辰开机授权中拟改为整数1-13；不新增m或mode字段。u仍是核销次数，不能拿编号代替次数。设备类型仍为lusikangcheng。'),
 p('1. 读取设备信息','h'),p('{"q":1}','code'),
 p('设备返回当前状态和nonce：','small'),p('{"q":1,"c":"i","s":1,\n"n":"00112233445566778899aabbccddeeff"}','code'),
 p('2. 露思康辰开机授权示例：脑龄五维，核销2次','h'),
 p('{"q":2,"c":1,"u":2,"e":1700000030,\n"x":"41638537597196183052aecgeigdifkh"}','code'),
 p('以上仅格式示例。e必须使用本次真实服务端授权的到期Unix秒；示例时间已经过期，不能直接用于开机。其他项目只替换c为表中对应整数。','small'),
 p('3. 已真实进入对应模式后返回成功','h'),p('{"q":2,"o":1,"s":2}','code'),
 p('失败示例（1001为原签名校验错误码）：','small'),p('{"q":2,"o":0,"e":1001}','code'),
 p('4. 授权回执缺失时，仅补查真实状态','h'),p('{"q":3}\n{"q":3,"s":2}','code'),
 p('待机必须返回s=1；只有已验证授权并真实工作才能返回s=2。成功、失败和状态回包均沿用原字段。','small'),
 PageBreak(),p('固定通信与验收','title'),
 table([['项目','要求'],['设备类型','lusikangcheng'],['设备编号 / 广播','LA + 12位大写十六进制 / LA- + 编号末6位'],['Service / Write / Notify','FFE0 / FFE1 / FFE1'],['分片与组帧','UTF-8 JSON + LF；每片最多20字节，按顺序写入，无固定片间延时'],['读取信息','5秒仍无完整响应，仅补发一次相同q=1，总窗口10秒'],['开机授权','不自动重发；回执最多等待10秒，缺失后q=3补查最多10秒']],[115,396]),
 p('凯撒校验规则保持原样','h'),
 p('将当前32位十六进制nonce统一为小写。零基位置index的偏移量为(4 × (index + 1)) mod 7。数字在0-9内循环，小写字母在a-z内循环；逐字比较计算结果x。二维码六位code不参与计算。'),
 p('n = 00112233445566778899aabbccddeeff\nx = 41638537597196183052aecgeigdifkh','code'),
 p('设备处理顺序','h'),
 p('先确认本连接当前nonce与x、次数u、到期时间e全部有效，再检查c是1-13的整数并启动对应模式。非法、缺失或不支持的c必须明确拒绝，不得回退到通用模式；失败不得伪报工作状态2。重复授权不得重复启动或累计服务。'),
 p('厂家需要确认','h'),
 p('① 接受c为整数1-13，不新增模式字段。\n② 按第1页逐项核对实际启动模式。\n③ 明确非法c的错误码，以及旧c="a"在新固件中的处理。\n④ 保留原分片、nonce、凯撒、次数、有效期和真实状态检查。\n⑤ 提供固件版本与13项逐条联调结果。'),
 p('启用边界','h'),p('厂家确认并完成固件及小程序联调前，不将这份拟议指令当成已上线协议。当前软件继续使用原授权报文；本稿未修改任何现网程序，也不证明实体设备已完成联调。','small')]
OUT.parent.mkdir(parents=True,exist_ok=True)
SimpleDocTemplate(str(OUT),pagesize=A4,leftMargin=42,rightMargin=42,topMargin=43,bottomMargin=55,title='露思康辰13项目与开机指令 - 厂家确认稿 V0.1',author='广州露思卓儿科技有限公司').build(story,onFirstPage=footer,onLaterPages=footer)
print(OUT)
