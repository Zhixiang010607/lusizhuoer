#!/usr/bin/env python3
"""Ten-page manufacturer document; never imports or rewrites old generators.

All identities and timestamps are offline examples. Numeric c=1..13 remains
a proposal, not an enabled firmware/client change. No secrets or live APIs.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Flowable, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
)

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'output/pdf/露思康辰_13项目完整蓝牙交互与字段说明_V0.2.pdf'
MANIFEST = ROOT / 'docs/ble/2026-12-03-lusikangcheng-13-projects.json'
PW, PH = A4
WIDTH = PW - 88
TOTAL = 10
NONCE = '00112233445566778899aabbccddeeff'
SIGNATURE = '41638537597196183052aecgeigdifkh'
EXPIRED_EXAMPLE = 1700000030
INK, GOLD, MUTED, LINE, PALE, WHITE = map(colors.HexColor, [
    '#332D26', '#80602D', '#756D63', '#DBCEBA', '#F5F0E7', '#FFFEFC',
])
CHAPTERS = [
    '适用范围与阅读导航', '13项目与指令对应表', '设备身份与固定通道',
    '每个字母与数据类型', '完整交互和等待时间', '全部收发报文',
    '20字节分片与组帧', 'nonce与校验值逐位计算', '可执行算法与变量解释',
    '设备执行、错误码与联调',
]


def wire(frame, lf=False):
    return (json.dumps(frame, separators=(',', ':'), ensure_ascii=True)
            + ('\n' if lf else '')).encode('utf-8')


def signature(nonce):
    if not isinstance(nonce, str) or not re.fullmatch(r'[0-9a-fA-F]{32}', nonce):
        raise ValueError('nonce must be 32 hexadecimal characters')
    result = ''
    for index, character in enumerate(nonce.lower()):
        offset = (4 * (index + 1)) % 7
        alphabet = ('0123456789' if '0' <= character <= '9'
                    else 'abcdefghijklmnopqrstuvwxyz')
        result += alphabet[(alphabet.index(character) + offset) % len(alphabet)]
    return result


def auth(command):
    return {'q': 2, 'c': command, 'u': 2, 'e': EXPIRED_EXAMPLE, 'x': SIGNATURE}


def setup_styles():
    pdfmetrics.registerFont(TTFont('LSKCFullCN', '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'))
    base = dict(fontName='LSKCFullCN', textColor=INK, wordWrap='CJK')
    return {
        'hero': ParagraphStyle('hero', **base, fontSize=25, leading=34, spaceAfter=12),
        'title': ParagraphStyle('title', **base, fontSize=19, leading=27, spaceAfter=12),
        'h': ParagraphStyle('h', **base, fontSize=12, leading=18, spaceBefore=9, spaceAfter=6),
        'p': ParagraphStyle('p', **base, fontSize=10.6, leading=16.1, spaceAfter=7),
        'small': ParagraphStyle('small', **base, fontSize=9, leading=13.2, spaceAfter=6),
        'cell': ParagraphStyle('cell', **base, fontSize=9.5, leading=13.8),
        'dense': ParagraphStyle('dense', **base, fontSize=8.9, leading=12.7),
        'head': ParagraphStyle('head', fontName='LSKCFullCN', textColor=colors.white,
                               fontSize=9.3, leading=13.8),
        'code': ParagraphStyle('code', fontName='Courier', fontSize=8.6, leading=12.1,
                               textColor=INK, backColor=PALE, borderPadding=7,
                               leftIndent=7, rightIndent=7, spaceBefore=3, spaceAfter=12),
    }


ST = None


def p(value, kind='p'):
    text = escape(str(value)).replace('\n', '<br/>')
    if kind == 'code':
        text = text.replace(' ', '&nbsp;')
    return Paragraph(text, ST[kind])


def table(head, rows, widths, dense=False, pad=5):
    data = [[p(x, 'head') for x in head]]
    data += [[p(x, 'dense' if dense else 'cell') for x in row] for row in rows]
    result = Table(data, colWidths=[WIDTH * w / sum(widths) for w in widths], repeatRows=1)
    result.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), GOLD),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [WHITE, PALE]),
        ('GRID', (0, 0), (-1, -1), .4, LINE),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('LEFTPADDING', (0, 0), (-1, -1), 7),
        ('RIGHTPADDING', (0, 0), (-1, -1), 7),
        ('TOPPADDING', (0, 0), (-1, -1), pad),
        ('BOTTOMPADDING', (0, 0), (-1, -1), pad),
    ]))
    result.spaceAfter = 7
    return result


def callout(title, text):
    t = Table([[p(title, 'h')], [p(text)]], colWidths=[WIDTH])
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), PALE),
        ('BOX', (0, 0), (-1, -1), .6, LINE),
        ('LEFTPADDING', (0, 0), (-1, -1), 11),
        ('RIGHTPADDING', (0, 0), (-1, -1), 11),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
    ]))
    t.spaceAfter = 7
    return t


class SequenceDiagram(Flowable):
    def __init__(self):
        super().__init__()
        self.width, self.height = WIDTH, 279

    def draw(self):
        c = self.canv
        left, right = 76, WIDTH - 76
        for x, label in [(left, '微信小程序'), (right, 'HC-08 / 设备固件')]:
            c.setFillColor(PALE); c.setStrokeColor(LINE)
            c.roundRect(x - 73, 248, 146, 27, 4, fill=1, stroke=1)
            c.setFillColor(INK); c.setFont('LSKCFullCN', 10)
            c.drawCentredString(x, 257, label)
            c.setStrokeColor(LINE); c.setDash(2, 3); c.line(x, 7, x, 244); c.setDash()
        steps = [
            (left, right, '连接FFE0/FFE1，先开启通知', False),
            (left, right, 'q=1：读取设备信息', False),
            (right, left, 'q=1,c="i"：当前s与n', False),
            (left, right, 'q=2：c、u、e、x授权', False),
            (right, left, '真实启动后：q=2,o=1,s=2', False),
            (left, right, '仅缺回执时：q=3查询状态', True),
            (right, left, 'q=3,s=1或2：如实返回', True),
        ]
        for i, (a, b, label, optional) in enumerate(steps):
            y = 222 - i * 33
            c.setStrokeColor(GOLD)
            c.setDash(3, 2) if optional else c.setDash()
            c.line(a, y, b, y)
            direction = 1 if b > a else -1
            c.line(b, y, b - direction * 5, y + 3)
            c.line(b, y, b - direction * 5, y - 3)
            c.setDash(); c.setFillColor(INK); c.setFont('LSKCFullCN', 9)
            c.drawCentredString(WIDTH / 2, y + 8, label)


def pages(data):
    result = [[
        p('给设备厂家、MCU固件开发与蓝牙联调人员', 'small'),
        p('露思康辰\n13项目蓝牙交互完整说明', 'hero'),
        p('V0.2 / 10页完整版 / 2026-12-03 / 厂家确认稿', 'small'),
        callout('先分清：现行协议与拟议指令',
                '现行软件授权仍发送c="a"。本稿拟仅把露思康辰授权的c改为整数1-13；'
                '其他字段和校验沿用原逻辑。数值指令尚未启用，须厂家确认并完成实体联调。'),
        Spacer(1, 10),
        table(['页', '内容', '读完能确认什么'], [
            ['1', '适用范围', '当前状态、稿件边界、阅读顺序'],
            ['2', '项目和指令', '13个完整名称与c=1-13逐项对应'],
            ['3', '身份和通道', '二维码、广播名、FFE0/FFE1及术语'],
            ['4', '字母字典', 'q/c/s/n/o/u/e/x和a/i的全部含义'],
            ['5', '交互时序', '谁先发、何时回、超时后如何处理'],
            ['6', '完整报文', '逐条JSON、方向、字节数、LF'],
            ['7', '分片组帧', '真实20字节分片、十六进制、接收缓冲'],
            ['8', '校验计算', '二维码code、n、x区别及32位逐字计算'],
            ['9', '参考代码', '可执行Python、变量与运算符解释'],
            ['10', '执行和联调', '既有错误码、验证顺序、厂家确认项'],
        ], [15, 38, 115], pad=4),
        p('HC-08是蓝牙模块型号；MCU是Microcontroller Unit，即设备主控微控制器。'
          '本稿不定义治疗参数、强度、时长或硬件执行器参数，13个名称只用于准确选择对应程序。', 'small'),
        p('独立新增说明稿，不覆写魔法柔肤任何代码、配置、算法或原PDF。'
          'V0.2是本说明稿的版本号，不是在BLE报文里增加ver字段。', 'small'),
    ], [
        p('02 / 13项目与指令对应表', 'title'),
        p('设备类型统一为lusikangcheng。系统拟按服务端权威完整项目名确定c，设备按c选择程序。'
          '项目名称已含模式含义，不增加m或mode字段，也不生成13个设备类型。以下c均为拟议JSON整数，不能加引号。'),
        table(['拟用c', '完整项目名称', '授权识别片段'], [
            [str(row['command']), row['name'], '{"q":2,"c":' + str(row['command']) + ',...}']
            for row in data['projects']
        ], [20, 105, 58], pad=6),
        p('省略号...仅表示本表省略了u/e/x，不能把省略号发给设备。第6页提供可解析的完整JSON。', 'small'),
        callout('三个数分别控制什么',
                'q=2表示“正在进行开机授权”；c=13表示“综合养护项目”；'
                'u=2表示“本次使用2次”。不能用c代替次数，也不能用u选择项目。'),
        p('非法、缺失或不支持的c应明确拒绝，不默认启动其他项目。'
          '非法模式错误码、旧c="a"的兼容行为及固件版本，须厂家在第10页确认。', 'small'),
    ], [
        p('03 / 设备身份与固定通道', 'title'),
        table(['身份项', '固定规则 / 离线示例'], [
            ['device_type', 'lusikangcheng：设备类型值，不是广播名，不逐项目变化。'],
            ['SN / LA', 'SN=Serial Number，设备序列号。LA是约定前缀，不另扩写英文含义。\nSN=LA+12位大写十六进制；例LA001122334455。'],
            ['广播名称', 'LA-加SN末6位；例LA-334455。必须精确匹配，同场多机末6位不冲突。'],
            ['二维码', 'nc://bind?sn=LA001122334455&code=123456'],
        ], [32, 146], pad=5),
        p('二维码中的每一部分', 'h'),
        table(['符号 / 字段', '含义'], [
            ['nc://bind', '约定扫码地址：nc是方案名，bind是路由名；不把它当HTTP网站。'],
            ['? / & / =', '?开始参数，&分隔参数，=连接参数名和值。'],
            ['sn', '机身序列号参数，必须对应这台机器的精确广播名。'],
            ['code', '6位数字字符串，例123456；保留前导0。只作扫码与审计关联，不参与x计算。'],
        ], [32, 146], dense=True, pad=4),
        p('BLE通信与名词', 'h'),
        table(['项 / 缩写', '值或含义'], [
            ['BLE / GATT', 'Bluetooth Low Energy：低功耗蓝牙；Generic Attribute Profile：通用属性配置。'],
            ['Service / UUID', '服务 / Universally Unique Identifier：通用唯一标识符。\nService为FFE0：0000FFE0-0000-1000-8000-00805F9B34FB。'],
            ['Characteristic', '特征值：Write与Notify都用FFE1。\n完整UUID：0000FFE1-0000-1000-8000-00805F9B34FB。'],
            ['Write / Notify', 'Write写入；Notify通知；Indicate带确认指示。先订阅，再收发。\n同时支持时优先writeNoResponse（无响应写入）。'],
            ['CCCD', 'Client Characteristic Configuration Descriptor：客户端特征配置描述符，用于通知/指示订阅。'],
            ['ATT / MTU', 'Attribute Protocol：属性协议；Maximum Transmission Unit：最大传输单元。\n本协议固定每片最多20字节，不依赖更大MTU。'],
        ], [32, 146], dense=True, pad=4),
        p('HC-08与MCU之间的串口波特率、引脚和电气参数不是本协议已约定内容，须依实际模块及原硬件设计确认。', 'small'),
    ], [
        p('04 / 每个字母与数据类型', 'title'),
        p('先看方向和q，再解释字段。同一字母在不同报文中可能有不同含义。'
          '下表列出本协议全部8个单字母字段，以及其中的两个固定字母值。'),
        table(['字段', '类型 / 出现场景', '完整含义与取值'], [
            ['q', '整数；全部交互', '步骤编号：1读取信息，2开机授权/结果，3查询实际状态。不是项目编号。'],
            ['c', '信息回包：字符串', '命令/内容标识。q=1时c="i"，i表示info（设备信息）。'],
            ['c', '授权下行', '现行c="a"，a表示auth（授权）；本稿拟改整数1-13，选择对应项目。'],
            ['s', '整数；设备上行', 'status，实际状态：1待机，2工作中。2不表示疗程结束。'],
            ['n', '字符串；信息回包', 'nonce，设备当前32位十六进制字符串。计算前统一小写。'],
            ['o', '整数；授权回包', 'ok的结果标识：1成功，0失败。必须结合真实s判断。'],
            ['u', '整数；授权下行', 'units/usage_count，本次使用次数，范围1-999。不是分钟、档位或模式。'],
            ['e', '整数；授权下行', 'expire_at，到期Unix秒。绝对时间，不是毫秒或剩余秒数。'],
            ['e', '整数；失败上行', 'error code，设备错误码；如1001表示校验不通过。不是时间。'],
            ['x', '字符串；授权下行', 'signature校验值字段，当前n按原凯撒规则得到32个字符。可含g-z，不限十六进制。'],
        ], [17, 43, 118], dense=True, pad=5),
        p('字母值与字段名不要混为一谈', 'h'),
        p('"c":"i"里的c是字段名、i是字符串值；"c":13里的13是数值。'
          'x是本协议选定的校验字段名，不人为扩写一个新的英文全称。q也以“步骤编号”的实际定义为准。'),
        table(['术语 / 符号', '解释'], [
            ['JSON / { }', 'JavaScript Object Notation，结构化文本格式；花括号包住一个对象。'],
            ['" " / : / ,', '双引号包字段名和字符串；冒号连接名和值；逗号分隔字段。\n整数不加引号；报文无注释、无尾逗号。'],
            ['UTF-8 / ASCII', 'UTF-8是Unicode字符的字节编码；本文报文均为ASCII子集，每个可见字符占1字节。'],
            ['LF / HEX', 'LF=Line Feed，换行字节0x0A；HEX指十六进制表示。\n文中\\n代表这个换行字节，不能发送反斜杠加n两个字节。'],
        ], [33, 145], dense=True, pad=4),
    ], [
        p('05 / 完整交互和等待时间', 'title'),
        p('实线是正常路径；虚线只在授权结果未收到时使用。'
          '设备收到完整有效帧即可处理，不必人为等满超时时间。'),
        SequenceDiagram(),
        table(['阶段', '小程序现有时间与重试规则'], [
            ['发现设备', '精确广播名扫描窗口最多15秒。'],
            ['读取q=1', '总窗口10秒；第5秒仍无完整信息，仅补发一次同q=1。\n有残片时手机先清空残片，设备应重新返回完整信息。'],
            ['授权q=2', '最多等待结果10秒；不自动重发授权。'],
            ['补查q=3', '授权回执缺失时只查真实状态，最多等10秒，不触发开机。'],
            ['授权有效期', '系统签发最长30秒，也可能更短；e以本次真实系统授权为准。\n此前90秒业务资格不是一条可重复开机90秒的指令。'],
        ], [31, 147], dense=True, pad=5),
        p('设备未真实启动不得返回s=2；单次写入成功也不等于执行成功。'
          '已有同台原授权才可按原流程恢复，不能仅凭任意设备的s=2冒认本次成功。'),
        p('RTC=Real-Time Clock，实时时钟。设备须沿用真实到期检查；没有时钟时应先确认原硬件方案，不能把e私自改成相对30秒。', 'small'),
    ], [
        p('06 / 全部收发报文', 'title'),
        p('以下是完整紧凑JSON。下行末尾必须有真实LF；上行字节数不含可选LF。'
          '时间1700000030仅作离线排版示例，早已过期，不能用于现在开机。', 'small'),
    ]]

    frames = [
        ('1 读取信息', '小程序 → 设备', {'q': 1}, True),
        ('2 返回信息', '设备 → 小程序', {'q': 1, 'c': 'i', 's': 1, 'n': NONCE}, False),
        ('3 授权脑龄五维，本次2次（拟议）', '小程序 → 设备', auth(1), True),
        ('4 授权综合养护，本次2次（拟议）', '小程序 → 设备', auth(13), True),
        ('5 已真实进入工作态', '设备 → 小程序', {'q': 2, 'o': 1, 's': 2}, False),
        ('6 授权失败示例', '设备 → 小程序', {'q': 2, 'o': 0, 'e': 1001}, False),
        ('7 补查状态', '小程序 → 设备', {'q': 3}, True),
        ('8 查询结果：工作中', '设备 → 小程序', {'q': 3, 's': 2}, False),
        ('9 查询结果：仍待机', '设备 → 小程序', {'q': 3, 's': 1}, False),
    ]
    for label, direction, frame, lf in frames:
        result[-1] += [
            p(f'{label} / {direction} / {len(wire(frame, lf))}字节', 'h'),
            p(wire(frame, lf).decode().replace('\n', r'\n'), 'code'),
        ]
    result[-1] += [p('第3与第4条是两种项目示例，不是在同一次办理中连发两条授权。'
                        '成功/状态回包不新增c回显；对应程序须在13项实体联调中逐项确认。', 'small')]

    result.append([
        p('07 / 20字节分片与组帧', 'title'),
        p('一条JSON是一条逻辑命令；GATT片段只是传输切片。'
          '先转UTF-8字节，再按最多20字节顺序发送；最后一片可以不足20字节。'),
        table(['示例帧', '总字节', '实际片长'], [
            ['q=1下行 / 信息上行', '8 / 60', '8 / 20+20+20'],
            ['c=1至9，u=2，10位e', '74', '20+20+20+14'],
            ['c=10至13，u=2，10位e', '75', '20+20+20+15'],
            ['授权成功 / 失败1001', '19 / 22', '19 / 20+2'],
            ['q=3下行 / 状态上行', '8 / 13', '8 / 13'],
        ], [91, 23, 64], dense=True, pad=5),
        p('c=13授权的四片：文本与同一片的HEX', 'h'),
    ])
    raw = wire(auth(13), True)
    for i in range(0, len(raw), 20):
        chunk = raw[i:i + 20]
        result[-1] += [p(f'第{i // 20 + 1}片 / {len(chunk)}字节', 'small'),
                       p(chunk.decode().replace('\n', r'\n') + '\n'
                         + ' '.join(f'{b:02X}' for b in chunk), 'code')]
    result[-1] += [
        p('接收固件应这样做', 'h'),
        p('连续追加字节 → 收到LF再取完整命令 → JSON解析与校验 → 执行一次 → 移除已处理帧。'
          '一个回调可能是半帧，也可能含多帧；不能按回调次数启动。'),
        p('设备上行可在完整顶层JSON闭合后结束，也可加LF；手机会跨片组帧，识别字符串及转义。'
          '不要夹带调试日志、补0x00或把半帧冒充完整信息。', 'small'),
        p('建议固件接收缓冲至少512字节；这是实现建议，不是新增线上长度字段。'
          '溢出、残帧、无效JSON不启动，断连清理旧残片。u/e位数改变要重算片数；'
          '不放大MTU、不加固定片间延时，q=2任一片失败都不自动重发。', 'small'),
    ]

    computation_rows = []
    for i in range(16):
        j = i + 16
        computation_rows.append([str(i), NONCE[i], str((4 * (i + 1)) % 7), SIGNATURE[i],
                                 str(j), NONCE[j], str((4 * (j + 1)) % 7), SIGNATURE[j]])
    result.append([
        p('08 / n与x：校验原理和逐位计算', 'title'),
        table(['名称', '由谁提供 / 如何使用'], [
            ['二维码code', '机身六位数字，只作扫码审计，不是开机密码，不参与x计算。'],
            ['当前nonce n', '设备q=1提供并保存同一个当前值；恰好32位十六进制，计算前小写化。'],
            ['校验值x', '系统按n计算，q=2发给设备；设备用自己的当前n重算，逐字比较32位。'],
        ], [33, 145], dense=True, pad=5),
        p('offset = (4 * (index + 1)) % 7\n'
          '数字循环：0123456789；字母循环：abcdefghijklmnopqrstuvwxyz', 'small'),
        p('index从0开始。数字按模10循环，字母按模26循环；字母不能只在a-f内循环。'
          '下表“移”是offset，“出”是输出字符。', 'small'),
        p('n = ' + NONCE + '\nx = ' + SIGNATURE, 'code'),
        table(['index', '入', '移', '出', 'index', '入', '移', '出'], computation_rows,
              [25, 13, 13, 13, 25, 13, 13, 13], dense=True, pad=3.5),
        p('例：index=0时0+4→4；index=1时0+1→1；index=24时c的字母索引2加2→e。'
          '结果x不是十六进制，可出现g、i、k等字母。', 'small'),
        p('x只由n得到，不包含c、u、e、SN或code；设备必须另外检查项目、次数、有效期。'
          '这是既有可逆凯撒式校验，不是AES（高级加密标准）或HMAC（带密钥的散列消息认证码），'
          '不另设Key（密钥）。不同业务允许重复n，不能永久封锁同一个nonce。', 'small'),
    ])

    example_code = '''import re

def signature(nonce):
    if not re.fullmatch(r"[0-9a-fA-F]{32}", nonce):
        raise ValueError("invalid nonce")
    result = ""
    for index, character in enumerate(nonce.lower()):
        offset = (4 * (index + 1)) % 7
        alphabet = ("0123456789" if "0" <= character <= "9"
                    else "abcdefghijklmnopqrstuvwxyz")
        result += alphabet[(alphabet.index(character) + offset)
                           % len(alphabet)]
    return result'''
    result.append([
        p('09 / 可执行算法与每个变量', 'title'),
        p('以下Python仅演示既有n→x计算，可由厂家离线运行并移植；'
          '不连接生产、不签发开机授权，也不是完整可烧录固件。'),
        p(example_code, 'code'),
        table(['变量 / 写法', '含义'], [
            ['nonce / result', '输入32字符设备随机值 / 最终32字符校验结果。'],
            ['index / character', '当前字符的零基位置0-31 / 该位置的小写输入字符。'],
            ['offset / alphabet', '本位偏移0-6 / 数字10字符表或小写字母26字符表。'],
            ['re / r"..."', 're是正则表达式模块；r是Python原始字符串前缀，不是BLE字段。'],
            ['[0-9a-fA-F]{32}', '仅0-9、a-f、A-F，恰好32个；fullmatch要求整串匹配。'],
            ['enumerate / lower', '枚举每个位置及字符 / 转小写，保证相同n得到相同x。'],
            ['* / + / %', '乘法 / 加法 / 取余。取余用于在字符表末尾循环回开头。'],
            ['len / index / [ ]', 'len求字符表长度；alphabet.index求字符位置；[ ]按位置取输出字符。'],
            ['+= / return', '把本位字符追加到result / 返回完整结果。'],
            ['signature / assert / ==', '校验函数名 / 离线断言 / 必须等于标准答案；均不是新增BLE字段。'],
        ], [40, 138], dense=True, pad=4),
        p('离线验算', 'h'),
        p('assert signature("' + NONCE + '") == "' + SIGNATURE + '"\n'
          'assert signature("' + NONCE.upper() + '") == "' + SIGNATURE + '"', 'code'),
        p('32位以外、含g的输入n必须失败；x可以含g-z，但n不能含g-z。'
          '比较整个x，不转整数、不截断、不丢前导0、不转大写。', 'small'),
    ])
    result.append([
        p('10 / 设备执行、错误码与联调', 'title'),
        p('完整组帧 → 检查待机和本次授权 → 校验c/u/e/x → 实际启动对应程序并保存工作态 → '
          '回o=1、s=2。失败不启动；工作中或重复授权不二次启动；q=1/q=3只读。', 'small'),
        p('既有客户端错误解释；不据此新增报文字段', 'h'),
        table(['上行e', '既有含义 / 厂家排查点'], [
            ['400 / 403 / 404', '格式不可识别 / 拒绝授权 / 不支持命令；检查完整JSON、q/c及固件能力。'],
            ['1001', '校验值无效；核对当前n、零基index、字母模26和完整32位x。'],
            ['1002', '授权已过期；核对绝对Unix秒和设备实际时钟。'],
            ['1003', '设备随机数不一致；使用本轮信息回包对应的当前n。'],
            ['1004', '拒绝重复授权；仅阻止同一授权重复执行，不永久封禁nonce。'],
            ['1005', '设备工作中；不得再次开机，保持真实工作状态。'],
            ['1006 / 1007', '编号不匹配 / 类型不匹配；核对机身二维码、广播和lusikangcheng配置。'],
            ['1008 / 1009', '工作命令不支持 / 原有安全配置不完整；核对固件实现。'],
            ['1011', '次数不符合要求；u应为整数1-999，不固定成1。'],
        ], [33, 145], dense=True, pad=4),
        p('错误码说明是当前客户端可识别的含义，不证明厂家固件已实现所有错误。'
          '1010未在现有字典定义；“非法1-13项目指令”的具体错误码仍待厂家确认，本文不自行分配。', 'small'),
        p('厂家逐项联调，全部通过再确认启用', 'h'),
        p('1. 同场多机编号、二维码、精确广播名和FFE0/FFE1一致。\n'
          '2. 随机片界、拆包、粘包和首读补发能正确组帧；残帧不启动。\n'
          '3. 标准n→x逐字一致；错x、过期e、非法u、非法c均不能启动。\n'
          '4. c=1至13逐条确认实际程序；c=13/u=2仍是综合养护、使用2次。\n'
          '5. 丢成功通知仅q=3补查，不重复启动；断连/断电恢复真实工作态。\n'
          '6. q=2任一片失败不自动重发；只读首片明确10007拒绝时，才可按原支持属性切换一次。', 'small'),
        callout('须厂家书面确认的三项',
                '接受c为整数1-13及对应程序；明确旧c="a"和非法c如何处理；'
                '提供固件版本、时钟/持久化方案及13项实体联调结果。确认前现网仍用原授权，'
                '魔法柔肤任何实现与原文档不变。'),
        p('10007是微信写属性错误，与设备e=1007不是同一个码。'
          'writeNoResponse是传输方式，不代表不需要设备业务回执。', 'small'),
    ])
    assert len(result) == TOTAL
    return result, frames, example_code


def verify_contract(data, frames, example_code):
    assert data['deviceType'] == 'lusikangcheng' and data['addModeField'] is False
    assert data['newModeProtocolStatus'] == 'manufacturer-confirmation-required-not-enabled'
    assert [x['command'] for x in data['projects']] == list(range(1, 14))
    assert len({x['name'] for x in data['projects']}) == 13
    assert all('系统' not in x['name'] for x in data['projects'])
    assert signature(NONCE) == signature(NONCE.upper()) == SIGNATURE
    namespace = {}
    exec(example_code, namespace)
    for nonce in [NONCE, NONCE.upper(), '0' * 32, 'f' * 32, '0123456789abcdef' * 2]:
        assert namespace['signature'](nonce) == signature(nonce)
    for bad in ['', '0' * 31, '0' * 33, 'g' * 32, ' ' + NONCE]:
        try:
            namespace['signature'](bad)
        except ValueError:
            pass
        else:
            raise AssertionError('invalid nonce accepted')
    assert [len(wire(f, lf)) for _, _, f, lf in frames] == [8, 60, 74, 75, 19, 22, 8, 13, 13]
    for command in range(1, 14):
        raw = wire(auth(command), True)
        chunks = [raw[i:i + 20] for i in range(0, len(raw), 20)]
        assert b''.join(chunks) == raw and max(map(len, chunks)) <= 20
        assert json.loads(raw)['c'] == command
        assert len(raw) == (74 if command < 10 else 75)
    assert [len(wire(auth(13), True)[i:i + 20]) for i in range(0, 75, 20)] == [20, 20, 20, 15]
    # Read-only contract check; never execute business/cloud-function code.
    source = (ROOT / 'miniprogram-app/miniprogram/services/ble-verification.js').read_text()
    for key, value in [('INFO_TIMEOUT_MS', 10000), ('INFO_RETRY_AFTER_MS', 5000),
                       ('AUTH_TIMEOUT_MS', 10000), ('STATUS_TIMEOUT_MS', 10000),
                       ('DISCOVERY_TIMEOUT_MS', 15000), ('WRITE_CHUNK_BYTES', 20)]:
        assert re.search(rf'const {key} = {value};', source), key
    assert 'return { q: 2, c: "a", u: usageCount, e: expireAt, x: signature };' in source


def build():
    global ST
    ST = setup_styles()
    data = json.loads(MANIFEST.read_text())
    content, frames, example_code = pages(data)
    verify_contract(data, frames, example_code)
    doc = SimpleDocTemplate(str(OUTPUT), pagesize=A4, leftMargin=44, rightMargin=44,
                            topMargin=53, bottomMargin=49,
                            title='露思康辰13项目完整蓝牙交互与字段说明 V0.2',
                            author='广州露思卓儿科技有限公司',
                            subject='Ten-page manufacturer proposal; numeric commands not enabled')
    heights = []
    usable = PH - 53 - 49 - 12
    story = []
    for i, items in enumerate(content):
        height = sum(f.wrap(WIDTH - 12, usable)[1] + f.getSpaceBefore() + f.getSpaceAfter() for f in items)
        heights.append(round(height, 2))
        if height > usable:
            raise ValueError(f'Page {i + 1} overflows: {height:.2f} > {usable:.2f}')
        if i:
            story.append(PageBreak())
        story.extend(items)
    def decorate(canvas, doc):
        page = canvas.getPageNumber()
        if page > TOTAL:
            raise ValueError('Unexpected extra PDF page')
        canvas.saveState()
        canvas.setStrokeColor(LINE); canvas.setLineWidth(.5)
        canvas.line(44, PH - 33, PW - 44, PH - 33)
        canvas.line(44, 36, PW - 44, 36)
        canvas.setFont('LSKCFullCN', 8.1); canvas.setFillColor(MUTED)
        canvas.drawString(44, PH - 24, '露思康辰 / HC-08 / 13项目 / V0.2 厂家确认稿')
        canvas.drawString(44, 22, '2026-12-03 / 数值开机指令待确认 / 原协议保持')
        canvas.drawRightString(PW - 44, 22, f'第 {page} / {TOTAL} 页')
        key = f'chapter-{page}'
        canvas.bookmarkPage(key); canvas.addOutlineEntry(f'{page:02d} {CHAPTERS[page - 1]}', key)
        canvas.restoreState()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    doc.build(story, onFirstPage=decorate, onLaterPages=decorate)
    print(json.dumps({'output':str(OUTPUT), 'sha256':hashlib.sha256(OUTPUT.read_bytes()).hexdigest(),
                      'pageContentHeights':heights, 'usableHeight':round(usable, 2),
                      'contractChecks':'passed'}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    build()
