#!/usr/bin/env python3
"""Build the Chinese, annotated operations guide without contacting production.

Requires reportlab. Fonts are embedded TrueType subsets, never customer images.
All phone panels are expressly labelled source-based interface illustrations.
"""
from pathlib import Path
import argparse
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4

ROOT = Path(__file__).resolve().parents[2]
W, H = A4
INK, MUTED = '#302a22', '#7c7062'
PAGE, SURFACE, SOFT, LINE = '#f3ede2', '#fffaf3', '#f5ead8', '#dfcfb4'
BROWN, GOLD, RED, GREEN = '#6f532e', '#a98243', '#b94137', '#087157'
REG, BOLD = 'GuideHeiti', 'GuideHeitiBold'
PAGES = 12


def color(value):
    return HexColor(value)


def lines(text, width, size, font=REG):
    result = []
    for paragraph in str(text).split('\n'):
        line = ''
        for char in paragraph:
            if line and pdfmetrics.stringWidth(line + char, font, size) > width:
                result.append(line)
                line = char
            else:
                line += char
        result.append(line)
    return result


class Guide:
    def __init__(self, path, regular, bold):
        pdfmetrics.registerFont(TTFont(REG, str(regular), subfontIndex=0))
        pdfmetrics.registerFont(TTFont(BOLD, str(bold), subfontIndex=0))
        self.c = canvas.Canvas(str(path), pagesize=A4, pageCompression=1, invariant=1)
        self.c.setTitle('露思卓儿客户建立、充值与核销图解使用指南')
        self.c.setAuthor('露思卓儿')
        self.c.setSubject('四条业务路径；客户与老师独立档案；圈注界面示意；人脸对象与扣次口径')
        self.page = 0
        self.bounds = []

    def box(self, x, top, width, height, fill=SURFACE, stroke=LINE, radius=9):
        self.c.setFillColor(color(fill))
        self.c.setStrokeColor(color(stroke or fill))
        self.c.setLineWidth(.65)
        self.c.roundRect(x, H-top-height, width, height, radius, fill=1, stroke=bool(stroke))

    def text(self, text, x, top, width, size=11, fill=INK, bold=False, leading=None):
        font = BOLD if bold else REG
        leading = leading or size*1.5
        rows = lines(text, width, size, font)
        self.c.setFont(font, size)
        self.c.setFillColor(color(fill))
        for i, row in enumerate(rows):
            self.c.drawString(x, H-top-size-i*leading, row)
        bottom = top+size+(len(rows)-1)*leading
        self.bounds.append((self.page, x, top, x+width, bottom, str(text)[:45]))
        assert bottom < H-18, (self.page, bottom, text)
        return bottom

    def center(self, text, x, top, width, size=10, fill=INK, bold=False):
        font = BOLD if bold else REG
        self.c.setFont(font, size)
        self.c.setFillColor(color(fill))
        self.c.drawCentredString(x+width/2, H-top-size, text)

    def start(self, title, subtitle, tag='操作图解'):
        if self.page:
            self.c.showPage()
        self.page += 1
        self.box(0, 0, W, 7, BROWN, None, 0)
        self.text('露思卓儿  /  客户服务操作指南', 32, 22, 400, 10, BROWN, True)
        self.text(tag, W-124, 22, 92, 9, MUTED)
        self.text(title, 32, 48, W-64, 21, INK, True)
        self.text(subtitle, 32, 84, W-64, 10.5, MUTED)
        self.c.setStrokeColor(color(LINE))
        self.c.line(32, H-122, W-32, H-122)
        self.text('2026.12.10  /  界面为圈注示意，非真实客户或生产操作截图', 32, H-31, W-130, 7.6, MUTED)
        self.center(f'{self.page:02d} / {PAGES:02d}', W-85, H-32, 54, 8.5, MUTED)
        self.c.bookmarkPage(f'p{self.page}')
        self.c.addOutlineEntry(title, f'p{self.page}', level=0, closed=False)

    def band(self, title, detail, top=735, height=56, warn=False):
        self.box(32, top, W-64, height, '#fff0ee' if warn else SOFT, None, 8)
        self.text(title, 44, top+9, W-88, 11, RED if warn else BROWN, True)
        self.text(detail, 44, top+28, W-88, 9.5, INK, leading=13)

    def note(self, n, anchor, top, title, body):
        x = 321
        tx, ty, tw, th = anchor
        self.c.setStrokeColor(color(RED)); self.c.setLineWidth(1.35)
        self.c.ellipse(tx-3, H-ty-th-3, tx+tw+3, H-ty+3)
        cy = top+10
        self.c.line(tx+tw+4, H-(ty+th/2), x-11, H-cy)
        self.c.setFillColor(color(RED)); self.c.circle(x, H-cy, 9, fill=1, stroke=0)
        self.center(str(n), x-9, cy-6, 18, 9, '#ffffff', True)
        self.text(title, x+17, top, W-x-49, 12, INK, True)
        self.text(body, x+17, top+25, W-x-49, 10.5, MUTED, leading=16)

    def finish(self):
        assert self.page == PAGES
        self.c.save()


class Phone:
    def __init__(self, g, title, top=150, height=558, section='老师账号', width=254):
        self.g, self.x, self.width = g, 32, width
        self.top, self.height = top, height
        self.y = top+75
        self.keys = {}
        g.box(self.x, top, width, height, PAGE, LINE, 15)
        g.box(self.x+1, top+1, width-2, 33, '#2f2921', None, 12)
        g.center('露思卓儿', self.x, top+9, width, 11, '#fffdf8', True)
        g.text(title, self.x+13, top+45, width-26, 14, INK, True)
        g.text(section, self.x+13, top+height-17, width-26, 7, MUTED)

    def heading(self, title, badge=None):
        self.g.text(title, self.x+15, self.y, self.width-30, 10.3, INK, True)
        self.y += 25

    def field(self, key, label, value, height=59, readonly=False, pill=None):
        self.g.text(label, self.x+15, self.y, self.width-30, 9, MUTED, True)
        top = self.y+17
        self.g.box(self.x+13, top, self.width-26, 34, SOFT if readonly else '#ffffff', LINE, 6)
        self.g.text(value, self.x+22, top+8, self.width-44, 9.3, INK)
        self.keys[key]=(self.x+13, top, self.width-26, 34)
        self.y += height
        return self.keys[key]

    def button(self, key, text, primary=True, height=34):
        top = self.y
        self.g.box(self.x+13, top, self.width-26, height, BROWN if primary else SOFT, None, 6)
        self.g.center(text, self.x+13, top+9, self.width-26, 9.5, '#fffdf8' if primary else BROWN, True)
        self.keys[key]=(self.x+13, top, self.width-26, height)
        self.y += height+12
        return self.keys[key]

    def info(self, text, height=38, fill=SOFT):
        self.g.box(self.x+13, self.y, self.width-26, height, fill, None, 5)
        self.g.text(text, self.x+21, self.y+7, self.width-42, 8.5, BROWN, leading=12)
        self.y += height+10

    def portrait(self, key, who, height=116):
        top=self.y
        self.g.box(self.x+13, top, self.width-26, height, '#eee4d6', None, 8)
        cx=self.x+self.width/2
        self.g.c.setStrokeColor(color('#ab9b83')); self.g.c.setLineWidth(1.4)
        self.g.c.ellipse(cx-18, H-top-53, cx+18, H-top-13)
        self.g.c.arc(cx-35,H-top-91,cx+35,H-top-45,0,180)
        self.g.center(who, self.x+13, top+height-28, self.width-26, 10, BROWN, True)
        self.keys[key]=(self.x+13,top,self.width-26,height)
        self.y += height+10
        return self.keys[key]


def overview(g):
    g.start('四条路线，先看选谁的档案', '先分清客户是否同意采集，再看是否充值；所有次数均按实际服务填写。', '路线总览')
    g.box(32,143,W-64,49,SOFT,None)
    g.text('总原则：人脸跟随所选客户档案，体验额度跟随登录老师。',44,156,W-88,12,BROWN,True)
    y=211
    routes=[
        ('A1  客户同意录脸、愿意充值','客户本人建档 → 客户充值并等总部通过 → 正常核销','选客户本人档案；扫客户本人；扣客户购买次数。',False),
        ('A2  客户同意录脸、只做体验','客户本人建档 → 老师账号办理体验核销','选客户本人档案；扫客户本人；扣登录老师体验额度。',False),
        ('B1  客户不愿扫脸、愿意充值','老师本人档案体验开机 → 真实客户档案补录核销','前提：真实客户已有合规档案，充值已通过；形成两笔单、两类扣次。',True),
        ('B2  客户不愿录脸、只做体验','老师本人资料建档 → 老师本人档案体验开机','扫老师本人；扣登录老师体验额度；体验单客户栏为老师本人。',True),
    ]
    for title,flow,result,dual in routes:
        g.box(32,y,W-64,112,SURFACE,LINE,10)
        g.text(title,46,y+12,W-92,13,BROWN,True)
        g.text(flow,46,y+41,W-92,11,INK,True)
        g.text(result,46,y+72,W-92,10,MUTED)
        y+=125
    g.band('新客户完全拒绝建档人脸：B1 仍有前置缺口', '当前建档必须有人脸及授权；不能用客户姓名配老师脸。拒绝录脸的新客户不能直接进入充值、补录。',top=722,height=68,warn=True)


def build_info(g):
    g.start('01  建立客户：先把姓名、生日填对', '入口：老师工作台 → 办理 → 客户建立。门店账号建立真实客户时自动锁定本店。')
    p=Phone(g,'建立客户')
    p.heading('客户资料')
    p.field('store','办理门店','天河门店（示例）  ⌄')
    p.field('name','客户姓名','王女士（示例）')
    p.field('birthday','生日','1988-03-08（示例）')
    p.field('notes','客户备注（可选）','按实际情况填写，最多 500 字',height=69)
    p.info('图示：真实客户档案\n老师本人档案也使用同一入口。',height=45)
    p.info('下一步：往下滑到“拍摄客户照片”。',height=37)
    g.note(1,p.keys['store'],168,'选择实际发生门店','输入门店名称关键词，再点选真实结果。老师本人的客户档案也必须建在本次办理门店。')
    g.note(2,p.keys['name'],291,'姓名必须对应档案本人','客户档案填客户真实姓名；老师本人档案填老师本人姓名。两类档案分开建立。')
    g.note(3,p.keys['birthday'],423,'填写档案本人的生日','客户档案填客户生日；老师本人档案填老师生日。不要随便填一个日期代替。')
    g.note(4,p.keys['notes'],555,'备注只写实际情况','可以注明“老师本人档案，用于本次约定的开机流程”。备注不会改变档案身份或扣次规则。')
    g.band('谁的资料、谁的脸，必须成套一致', '客户姓名＋客户生日＋客户本人脸；或老师姓名＋老师生日＋老师本人脸。建档本身不扣次数。')


def build_face(g):
    g.start('02  建立客户：拍档案本人的脸', '同意和现场拍照缺一不可；看到建立成功及客户编号后，再进行下一步。')
    p=Phone(g,'建立客户')
    p.heading('拍摄客户照片 · 现场拍摄')
    p.portrait('face','王女士本人（示意，非照片）',height=139)
    p.button('camera','打开摄像头')
    p.y+=9
    p.field('consent','采集授权','☑ 已取得档案本人明确授权',height=73,readonly=True)
    p.button('create','验证照片并建立客户')
    p.info('成功后：核对姓名、生日、客户编号。',height=39)
    g.note(1,p.keys['face'],166,'先核对“这是给谁建档”','图示是王女士档案，所以拍王女士。如果建立的是林老师本人档案，则拍林老师本人。')
    g.note(2,p.keys['camera'],301,'现场拍摄本人正脸','仅现场前置摄像头。正对镜头，光线清楚，无口罩遮挡或多人入镜；不要拍照片或屏幕。')
    g.note(3,p.keys['consent'],438,'取得真实、明确授权','客户档案须客户同意；老师本人档案须老师本人同意。对方拒绝时，不勾选虚假的同意。')
    g.note(4,p.keys['create'],567,'等待完整建立成功','点击后等照片、人脸与资料完整成功。失败或超时不等于建立成功；不连续重复建档。')
    g.band('此步骤不产生充值、不扣客户次数，也不扣老师体验额度', '“验证照片并建立客户”只是完成所选门店的客户档案，不等于完成服务或开机。')


def recharge(g):
    g.start('03  客户充值：选真实客户档案', 'A1 与 B1 的充值对象都是真实购买服务的客户，不能充值到老师本人的客户档案。')
    p=Phone(g,'为客户提交充值单')
    p.field('customer','第一步：确认客户','天河门店 / 王女士 / 已确认',readonly=True)
    p.field('project','项目','露思康辰-脑龄五维  ⌄')
    p.field('teacher','业务老师（自动绑定）','林老师（当前登录老师）',readonly=True)
    p.field('count','充值次数','10')
    p.info('产品赠予可选；没有赠品就留空。',height=35)
    p.button('submit','提交充值申请')
    p.info('待总部审核 → 审核通过后余额生效。',height=38)
    g.note(1,p.keys['customer'],166,'选真实客户，再确认照片','先选门店，再选择王女士。核对档案照片、姓名和生日，点“确认这位客户”。充值不需要再扫脸。')
    g.note(2,p.keys['project'],299,'选客户实际购买项目','后续正常核销或补录必须选择对应项目；不同项目的次数不能混用。')
    g.note(3,p.keys['count'],432,'填写实际购买次数','例：购买 10 次就填 10；不是填金额。老师账号自动绑定当前登录老师。')
    g.note(4,p.keys['submit'],565,'提交以后等审核通过','“提交成功／待审核”还不是可用余额。总部通过后，示例客户该项目余额才增加 10 次。')
    g.band('充值不扫现场人脸；审核通过才增加客户次数', '客户示例：0 → 10 次；老师体验额度不变。B1 同样要先有真实客户档案并完成充值审核。')


def choose_customer(g):
    g.start('04  每次核销前：先门店，再客户', '正常核销与体验核销都先明确档案；系统不会扫一张脸自动搜索所有客户。')
    p=Phone(g,'客户项目核销')
    p.heading('第一步：确认客户')
    p.field('store','办理门店','天河门店（已点选）')
    p.field('select','现有客户  /  姓名／生日','王女士 · 1988-03-08  ⌄')
    p.portrait('photo','所选档案留存照（示意）',height=112)
    p.info('王女士 / 1988-03-08 / 示例客户编号',height=38)
    p.button('confirm','确认这位客户')
    g.note(1,p.keys['store'],166,'门店不能选错','老师先搜索、点选门店。门店账号自动锁定本店；客户名单只属于当前门店。')
    g.note(2,p.keys['select'],300,'下拉选择或精确查找','点开“现有客户”下拉选择；也可切“姓名／生日”，任填一项查询，两项都填则同时匹配。')
    g.note(3,p.keys['photo'],436,'照片代表后面要验证的人','选王女士档案就核对王女士照片；选林老师本人档案就核对林老师照片。照片未读到时先等待读取。')
    g.note(4,p.keys['confirm'],567,'核对后再确认','确认后才选项目和次数。切换门店或客户后，原来的项目、人脸验证与设备资格需要重新办理。')
    g.band('人脸是与“刚刚选中的档案”做 1:1 比对', '不是登录老师的人脸门禁，也不是扫任意一个人就能开机。选谁的档案，就验证档案本人。')


def normal(g):
    g.start('05  正常核销：扣客户购买次数', '路线 A1：客户建档 → 充值并审核通过 → 办理 → 核销办理。')
    p=Phone(g,'客户项目核销')
    p.field('customer','已确认客户','王女士 / 天河门店',readonly=True)
    p.heading('第二步：选择项目信息')
    p.field('project','项目','露思康辰-脑龄五维（剩余 10 次）')
    p.field('count','核销次数（必填）','2')
    p.field('teacher','业务老师（自动绑定）','林老师',readonly=True)
    p.info('本次正常核销：扣王女士 2 次。',height=39)
    p.info('下一步：拍王女士本人并验证。',height=39)
    g.note(1,p.keys['customer'],166,'客户档案：王女士','这是实际接受服务并消费购买次数的客户；不要误选老师本人的客户档案。')
    g.note(2,p.keys['project'],301,'项目必须有客户剩余次数','项目列表按客户当前余额显示。充值还在待审核、余额为零时，不能当作已经有次数。')
    g.note(3,p.keys['count'],435,'次数由办理人自行填写','例：本次实际核销 2 次就填 2。允许 1-999 的整数，且不得超过该项目当前可用次数。')
    g.note(4,p.keys['teacher'],567,'登录老师与客户是两回事','老师账号自动归属当前老师；这不改变扫脸对象。下一页扫王女士，扣王女士购买次数。')
    g.band('示例扣次：客户 10 → 8 次；老师体验额度不变', '拍照或验证通过时尚未扣次；设备确认启动并完成系统核销落单后，再核对工单和余额。')


def face_device(g):
    g.start('06  人脸验证后，再扫码连接设备', '正常核销与体验核销共用此顺序。这里的“扫码”指扫设备二维码。')
    p=Phone(g,'片段一：拍照并验证',height=270,section='画面示意 / 正常与体验通用')
    p.portrait('face','所选档案本人（示意）',height=91)
    p.button('verify','用该照片验证客户',primary=False)
    p.y+=3
    q=Phone(g,'片段二：设备扫码与蓝牙连接',top=446,height=263,section='人脸通过后才进入此窗口')
    q.field('timer','资格剩余时间','90 秒内扫码；尚未扣次',height=60,readonly=True)
    q.field('context','核对项目 / 设备类型 / 本次次数','与本次所选项目和次数一致',height=62,readonly=True)
    q.button('scan','扫码设备二维码 / 开启蓝牙')
    g.note(1,p.keys['face'],166,'谁的档案，就拍谁本人','A1、A2 选王女士就拍王女士；B1、B2 选林老师本人档案就拍林老师。不是固定扫登录老师。')
    g.note(2,p.keys['verify'],296,'点击验证，等待通过','照片先完成质量、活体与 1:1 比对。通过后点“开始设备核销”，进入设备窗口。验证未通过不能扫码开机。')
    g.note(3,q.keys['timer'],450,'90 秒资格不是扣次成功','在有效时间内扫码连接。仅拍照、验证通过或出现倒计时，都不能当作已核销。')
    g.note(4,q.keys['scan'],574,'扫码连接正确的设备','按提示开启蓝牙并扫码，等待设备启动与工单结果。结果待确认时先恢复原单，不重复扫码、重复扣次。')
    g.band('扫脸对象由档案决定，扣次对象由核销类型决定', '正常：扣客户余额；体验：扣当前登录老师额度。补录没有本页的人脸、二维码和蓝牙开机步骤。')


def experience(g):
    g.start('07  客户愿意露脸，只体验不充值', '路线 A2：客户本人建档 → 老师账号 → 办理 → 体验核销。')
    p=Phone(g,'体验核销')
    p.field('customer','第一步：确认客户','王女士 / 天河门店',readonly=True)
    p.field('project','项目','露思康辰-脑龄五维（老师可用 50 次）')
    p.field('count','体验次数（必填）','1')
    p.field('teacher','业务老师（自动绑定）','林老师（当前登录老师）',readonly=True)
    p.info('第三步：拍王女士本人并验证。\n第四步：扫码连接设备。',height=53)
    p.info('客户购买余额不减少。',height=35)
    g.note(1,p.keys['customer'],167,'选真正体验客户的档案','客户同意录脸时，建王女士的资料和人脸；体验也选择王女士，扫王女士本人。')
    g.note(2,p.keys['project'],300,'从老师可用体验项目中选','列表只显示当前登录老师已经配置且还有额度的体验项目；不是读取客户购买余额。')
    g.note(3,p.keys['count'],435,'填写本次实际体验次数','例：体验 1 次就填 1。次数不能超过当前老师该项目的可用体验额度。')
    g.note(4,p.keys['teacher'],568,'扣的是当前登录老师','不是扣所选客户，不是扣其他老师。门店和总部账号不能办理体验核销。后续扫脸、扫码见第 6 步。')
    g.band('示例扣次：林老师体验额度 50 → 49 次；客户购买余额不变', '体验成功后，体验工单客户栏是王女士，业务老师为林老师。没有充值，也不需要补录扣客户。')


def teacher_experience(g):
    g.start('08  不愿露脸、只体验：老师本人档案', '路线 B2：老师本人资料建立独立客户档案 → 选老师档案体验开机。')
    p=Phone(g,'体验核销')
    p.field('customer','第一步：确认客户','林老师本人 / 天河门店',readonly=True)
    p.field('project','体验项目','露思康辰-脑龄五维（老师可用 50 次）')
    p.field('count','体验次数（必填）','1')
    p.field('teacher','业务老师（自动绑定）','林老师（当前登录老师）',readonly=True)
    p.portrait('face','林老师本人（示意）',height=95)
    g.note(1,p.keys['customer'],168,'先建老师本人的客户档案','姓名、生日、现场人脸全部属于林老师本人，并取得林老师本人授权。不是借用王女士姓名登记老师脸。')
    g.note(2,p.keys['project'],301,'确认老师有这个项目额度','当前登录林老师办理时，扣林老师的体验额度。档案本人和登录老师建议一致，避免记错人。')
    g.note(3,p.keys['count'],435,'按实际开机服务次数填','例：1 次填 1；正常通过人脸、设备启动并成功落单后，林老师该项目体验额度扣 1 次。')
    g.note(4,p.keys['face'],568,'扫林老师本人，不扫拒绝者','因为当前选择的是林老师本人的客户档案。之后按第 6 步扫码设备；仅做体验时不提交客户补录。')
    g.band('记录落点：这张体验单的“客户”是林老师本人', '不会自动生成拒绝录脸者的客户档案或个人体验历史；扣登录老师额度，不扣真实客户购买次数。')


def dual_paid(g):
    g.start('09  不愿扫脸、已充值：两份档案切换', '路线 B1：真实客户已有合规档案且充值已通过；开机体验和客户消费分别落单。')
    p=Phone(g,'第一笔：老师档案体验开机',height=262,section='老师账号办理 / 实际生成体验工单')
    p.field('teacher_customer','所选客户档案','林老师本人',height=60,readonly=True)
    p.field('teacher_face','验证人脸 / 扣次','林老师的脸 / 林老师体验额度 -1',height=60,readonly=True)
    p.info('完成扫码、设备启动与体验单。',height=35)
    q=Phone(g,'第二笔：真实客户补录核销',top=439,height=270,section='另提交一张补录申请 / 待总部审核')
    q.field('real_customer','切换所选客户档案','王女士 / 实际消费项目',height=60,readonly=True)
    q.field('debit','补录次数 / 扣次时点','1 次 / 总部审核通过后扣客户',height=60,readonly=True)
    q.button('submit','提交核销申请')
    g.note(1,p.keys['teacher_customer'],168,'开机这笔，选老师本人档案','使用老师自己的姓名、生日、人脸档案。体验项目、次数与实际服务核对一致。')
    g.note(2,p.keys['teacher_face'],300,'扫老师脸，先扣老师体验额度','扣当前登录老师，不是按客户栏名字决定额度。此时不会扣王女士购买次数。记录实际体验工单编号。')
    g.note(3,q.keys['real_customer'],451,'服务后换回真实客户档案','进入“办理 → 补录核销”，重新选择门店、王女士和实际消费项目。不能继续选林老师档案扣客户次数。')
    g.note(4,q.keys['debit'],575,'提交补录，等总部核对','填写实际消费次数与真实关联信息。提交只是待审核；只有审核通过才扣王女士余额，不会再次开机。')
    g.band('同次服务可能形成：1 笔体验＋1 笔正常核销统计', '两笔单独立；补录不会自动返还老师额度、不会自动合并体验单。必须分别核对，不能说系统只扣了一笔。',warn=True)


def supplement(g):
    g.start('10  补录核销：不扫脸、不开机', '入口：老师或门店 → 办理 → 补录核销。仅记录真实已经发生、需要核对的消费。')
    p=Phone(g,'补录核销')
    p.field('customer','第一步：确认客户','王女士 / 天河门店',readonly=True)
    p.field('project','项目','露思康辰-脑龄五维（客户剩余 10 次）')
    p.field('count','核销次数（必填）','1')
    p.field('teacher','业务老师（自动绑定）','林老师',readonly=True)
    p.field('note','门店留言（可选）','实际服务日期、次数；关联真实体验单号',height=67)
    p.button('submit','提交核销申请')
    p.info('待总部审核；通过后按正常核销扣次。',height=36)
    g.note(1,p.keys['customer'],167,'选要扣购买次数的真实客户','示例为王女士。客户必须已经有本店可确认的合规档案；缺少档案时不能直接提交补录。')
    g.note(2,p.keys['count'],299,'填写客户本次实际消费次数','不是为了抵老师额度而随意填数。总部通过时会重新检查客户该项目余额，余额不足不能通过。')
    g.note(3,p.keys['note'],432,'留言建议写清关联事实','写实际服务日期、项目、消费次数及真实体验单号。没有实际编号不要编造；留言不会自动关联或冲销两张单。')
    g.note(4,p.keys['submit'],567,'总部审核通过才扣客户','待审、驳回均不扣客户次数；审核通过后按正常核销计入查询、业务汇总及客户记录。补录本身没有扫码开机。')
    g.band('独立示例：客户 10 → 9 次；本次补录不扣老师体验额度', 'B1 前面的体验已另扣老师 1 次。补录通过不会返还该 1 次，也不会再生成设备开机授权。')


def final_check(g):
    g.start('11  用完以后，按这张表核对', '各行示例独立计算；示例均为本次服务 1 次。正常示例若填 2 次，则按 2 次核对。', '现场速查')
    x=32;y=145;width=W-64
    cols=[117,110,110,width-337]
    headers=['操作','验证谁的脸','扣谁的次数','什么时候扣']
    for i,h in enumerate(headers):
        xx=x+sum(cols[:i]);g.box(xx,y,cols[i],39,SOFT,LINE,0);g.center(h,xx,y+12,cols[i],10,INK,True)
    rows=[
        ['客户建档','档案本人','不扣次','建档成功只建档'],
        ['客户充值','不采集现场脸','客户增加购买次数','总部审核通过'],
        ['正常核销','所选客户档案本人','客户购买次数 -1','设备启动且落单成功'],
        ['体验核销','所选客户档案本人','登录老师体验额度 -1','设备启动且落单成功'],
        ['补录核销','不做人脸验证','真实客户购买次数 -1','总部审核通过'],
    ]
    y+=39
    for row in rows:
        for i,t in enumerate(row):
            xx=x+sum(cols[:i]);g.box(xx,y,cols[i],55,SURFACE,LINE,0);g.text(t,xx+9,y+12,cols[i]-18,9.5,INK,leading=14)
        y+=55
    g.box(32,484,width,101,SURFACE,LINE)
    g.text('两种“客户不愿露脸”，处理不一样',45,497,width-26,13,BROWN,True)
    g.text('已有真实客户档案、只是不愿本次扫脸：可按本指南 B1 分别记录老师体验开机与客户补录。\n新客户完全拒绝录入人脸：当前不能建立其真实客户档案，因此 B1 的客户充值、补录仍无法直接完成。B2 可用老师本人档案体验，但记录归老师本人客户档案。',45,526,width-26,10.5,MUTED,leading=16)
    g.box(32,602,width,106,SURFACE,LINE)
    g.text('遇到异常，先核对原结果',45,614,width-26,13,BROWN,True)
    g.text('• 人脸不匹配：先核对选中的档案，不用另一个人的脸凑成功。\n• 设备启动、页面却待确认：先点“检查上次核销结果”，不要重复扫码或另建一单。\n• 补录或充值待审：等待总部核对，不把待审当作已经生效。\n• 两笔业务需人工核对：真实工单编号写清楚，不伪造关联或自动冲抵。',45,643,width-26,10,MUTED,leading=15)
    g.band('最后记住：先选门店和档案，再验证档案本人', '正常扣客户；体验扣登录老师；补录审核后扣客户。姓名、生日和人脸必须属于同一个档案本人。',top=728,height=63)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,default=ROOT/'output/pdf/lusizhuoer-customer-operations-guide.pdf')
    parser.add_argument('--regular-font',type=Path,default=Path('/System/Library/Fonts/STHeiti Light.ttc'))
    parser.add_argument('--bold-font',type=Path,default=Path('/System/Library/Fonts/STHeiti Medium.ttc'))
    args=parser.parse_args();args.output.parent.mkdir(parents=True,exist_ok=True)
    guide=Guide(args.output,args.regular_font,args.bold_font)
    for draw in [overview,build_info,build_face,recharge,choose_customer,normal,face_device,experience,teacher_experience,dual_paid,supplement,final_check]:
        draw(guide)
    guide.finish()
    print(f'{args.output}\npages={guide.page}; embedded Chinese fonts; synthetic vector interface panels')


if __name__=='__main__':
    main()
