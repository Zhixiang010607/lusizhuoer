#!/usr/bin/env python3
"""Build a guide from unaltered, native WeChat Mini Program screenshots.

Screenshot inputs contain isolated, fictional fixtures. This builder neither
redraws the interface nor accesses production, biometrics, or BLE devices.
"""
from pathlib import Path
import argparse
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from PIL import Image

ROOT=Path(__file__).resolve().parents[2]
ASSETS=Path(__file__).parent/'assets/customer-operations-guide'
W,H=A4
PAGES=14
INK,MUTED,BROWN,RED='#302a22','#7c7062','#6f532e','#b94137'
REG,BOLD='GuideHeiti','GuideHeitiBold'


def wrap(text,width,size,font):
    rows=[]
    for para in str(text).split('\n'):
        line=''
        for ch in para:
            if line and pdfmetrics.stringWidth(line+ch,font,size)>width:
                rows.append(line);line=ch
            else:line+=ch
        rows.append(line)
    return rows


class Guide:
    def __init__(self,path,regular,bold):
        pdfmetrics.registerFont(TTFont(REG,str(regular),subfontIndex=0))
        pdfmetrics.registerFont(TTFont(BOLD,str(bold),subfontIndex=0))
        self.c=canvas.Canvas(str(path),pagesize=A4,pageCompression=1,invariant=1)
        self.c.setTitle('露思卓儿顾客建档与核销操作指南 - 实图修订版')
        self.c.setAuthor('露思卓儿')
        self.c.setCreator('Lusizhuoer annotated native-screen guide builder')
        self.page=0

    def box(self,x,top,w,h,fill='#fffaf3',stroke='#dfcfb4',radius=8):
        self.c.setFillColor(HexColor(fill));self.c.setStrokeColor(HexColor(stroke or fill));self.c.setLineWidth(.6)
        self.c.roundRect(x,H-top-h,w,h,radius,fill=1,stroke=bool(stroke))

    def text(self,text,x,top,width,size=10.5,fill=INK,bold=False,leading=None):
        font=BOLD if bold else REG;leading=leading or size*1.5
        self.c.setFont(font,size);self.c.setFillColor(HexColor(fill))
        rows=wrap(text,width,size,font)
        for i,row in enumerate(rows):self.c.drawString(x,H-top-size-i*leading,row)
        assert top+size+(len(rows)-1)*leading<H-18,(self.page,text)

    def center(self,text,x,top,w,size=9,fill=INK,bold=False):
        self.c.setFont(BOLD if bold else REG,size);self.c.setFillColor(HexColor(fill));self.c.drawCentredString(x+w/2,H-top-size,text)

    def start(self,title,subtitle,tag='真实页面圈注'):
        if self.page:self.c.showPage()
        self.page+=1
        self.box(0,0,W,7,BROWN,None,0)
        self.text('露思卓儿 / 顾客服务操作指南',32,22,400,10,BROWN,True)
        self.text(tag,W-127,22,95,9,MUTED)
        self.text(title,32,48,W-64,20,INK,True)
        self.text(subtitle,32,84,W-64,10.3,MUTED)
        self.c.setStrokeColor(HexColor('#dfcfb4'));self.c.line(32,H-122,W-32,H-122)
        self.text('2026.12.10 / 实际小程序页面截图，使用隔离演示数据；非生产业务或人脸验收',32,H-31,W-120,7.2,MUTED)
        self.center(f'{self.page:02d} / {PAGES:02d}',W-85,H-32,54,8.5,MUTED)
        self.c.bookmarkPage(f'p{self.page}');self.c.addOutlineEntry(title,f'p{self.page}',0,False)

    def note(self,n,anchor,top,title,body):
        x=322;ax,ay,aw,ah=anchor
        self.c.setStrokeColor(HexColor(RED));self.c.setLineWidth(1.2)
        self.c.ellipse(ax-2,H-ay-ah-2,ax+aw+2,H-ay+2)
        self.c.line(ax+aw+3,H-ay-ah/2,x-11,H-top-10)
        self.c.setFillColor(HexColor(RED));self.c.circle(x,H-top-10,9,fill=1,stroke=0)
        self.center(str(n),x-9,top+3,18,9,'#ffffff',True)
        self.text(title,x+17,top,W-x-49,11.5,INK,True)
        self.text(body,x+17,top+25,W-x-49,10.2,MUTED,leading=16)

    def band(self,title,body,warn=False):
        self.box(32,733,W-64,61,'#fff0ee' if warn else '#f5ead8',None)
        self.text(title,44,741,W-88,10.8,RED if warn else BROWN,True)
        self.text(body,44,762,W-88,9.2,INK,leading=13)

    def finish(self):
        assert self.page==PAGES,self.page
        self.c.save()


class Screen:
    def __init__(self,g,name):
        self.g=g;self.x=32;self.top=148;self.width=260
        p=ASSETS/(name+'.png')
        with Image.open(p) as im:self.pw,self.ph=im.size
        self.scale=self.width/self.pw
        self.height=self.ph*self.scale
        assert self.top+self.height<725
        g.c.drawImage(ImageReader(str(p)),self.x,H-self.top-self.height,width=self.width,height=self.height,mask='auto')

    def r(self,x,y,w,h):
        assert 0<=x and 0<=y and x+w<=self.pw+1 and y+h<=self.ph+1,(x,y,w,h)
        return (self.x+x*self.scale,self.top+y*self.scale,w*self.scale,h*self.scale)


def notes(g,s,items):
    for n,(rect,title,body) in enumerate(items,1):g.note(n,s.r(*rect),[170,300,435,570][n-1],title,body)


def build(g):
    g.start('01 从建立顾客档案开始：姓名、生日','两条路线都先核对顾客真实姓名、生日；是否同意人脸采集，另外说明。')
    s=Screen(g,'01-customer-details')
    notes(g,s,[
        ((28,300,478,60),'先选本次办理门店','老师输入门店关键词，再点选真实结果；门店账号自动锁定本店。'),
        ((28,433,478,61),'填写顾客真实姓名','愿意露脸或不愿露脸，顾客姓名都写顾客本人的，不写老师姓名代替。图中姓名仅是演示。'),
        ((28,537,478,61),'选择顾客本人的生日','按顾客提供的真实生日选择，不用老师生日代替。名字、生日与人脸采集意愿是不同信息。'),
        ((28,642,478,64),'备注按实际情况写','可如实写“顾客不愿采集人脸”。备注不等于人脸授权，也不会自动让建档跳过拍照。'),
    ])
    g.band('先填资料与“档案已保存成功”是两个阶段','当前版本仍要求照片与授权后才能保存；只有姓名、生日时尚未生成完整顾客档案，见第 2 页。',True)

    g.start('02 愿意采集人脸：拍照、授权、保存','填好姓名生日后往下滑。此页是真实建档页面，尚未拍照时按钮呈禁用状态。')
    s=Screen(g,'02-customer-photo')
    notes(g,s,[
        ((45,448,443,367),'拍顾客本人正脸','本档案填王女士姓名、生日，就拍王女士本人。清楚、单人、无遮挡；不要拍别人的脸或手机里的照片。'),
        ((46,828,442,57),'点击“打开摄像头”','现场使用前置摄像头拍照；拍完后检查画面。此截图为拍照之前，所以仍显示等待现场照片。'),
        ((28,920,477,48),'取得本人明确授权','同意后再勾选。顾客拒绝采集时，不替他勾同意，不把“愿意给名字生日”当作同意采集人脸。'),
        ((141,995,251,62),'点击验证照片并建立客户','拍摄和授权完成后按钮才可用。等完整成功、取得客户编号后再充值或核销；失败不等于建档成功。'),
    ])
    g.band('不愿露脸的新顾客：当前不能只填姓名生日就保存','这个限制来自现有界面与服务端流程。是否新增无脸建档另待确认；本次指南不假装已有该功能。',True)

    g.start('03 老师本人另建一份独立客户档案','仅用于你指定的老师本人档案体验开机路线；不覆盖、不替代真实顾客资料。')
    s=Screen(g,'03-teacher-customer-details')
    notes(g,s,[
        ((28,300,478,60),'建在本次实际办理门店','选择与本次设备服务相同的门店。其他门店的客户档案不会自动出现在本店选择框。'),
        ((28,433,478,61),'这一份填老师本人姓名','例如林老师本人。与第一页的王女士顾客档案分开，不把王女士姓名和林老师人脸混在一起。'),
        ((28,537,478,61),'生日和人脸也属于老师本人','填写老师真实生日，再按第 2 页步骤拍老师本人、取得老师本人授权并完成保存。'),
        ((28,642,478,64),'备注说明本档案实际用途','可写“老师本人独立客户档案”。它仍是客户档案，不是新增老师登录账号；不会把拒绝者登记为此人。'),
    ])
    g.band('两份档案分清楚：顾客自己的资料、老师自己的资料','体验开机选择老师本人档案时，体验单的客户栏会记老师本人，不会自动变成真实受服务顾客。')

    g.start('04 办理业务前：选门店、选对档案','充值、正常核销、体验与补录都要确认对象；下面是真实的客户下拉与确认按钮。')
    s=Screen(g,'normal-customer-confirm')
    notes(g,s,[
        ((28,300,478,60),'选择当前门店','搜索并点选结果。改选门店后要重新选择客户、项目和次数，不沿用上一位顾客。'),
        ((45,515,444,59),'下拉选客户或按资料查询','点现有客户下拉；也可切“姓名／生日”，任填一项查找。两项都填时同时匹配。'),
        ((47,617,441,135),'核对姓名、生日与档案照','这里演示选择王女士。演示头像只是截图占位，实际业务必须读取所选档案的真实留存照。'),
        ((142,762,249,59),'点击“确认这位客户”','照片载入并确认对象无误后再点。客户姓名相同，继续核对生日和编号，不随便选第一个。'),
    ])
    g.band('人脸跟着所选档案：选谁，就验证谁本人','真实顾客档案验证真实顾客；老师本人档案验证老师本人。系统不会扫一张脸自动搜索所有客户。')

    g.start('05 愿意充值：填写真实顾客的充值单','入口：办理 → 办卡充值；先按第 4 页确认真实购买服务的顾客。')
    s=Screen(g,'new-project')
    notes(g,s,[
        ((26,245,480,62),'选择顾客实际购买的项目','例如露思康辰-脑龄五维。后续消费选对应项目，不能用另一个项目的次数代扣。'),
        ((26,350,480,62),'业务老师自动绑定','老师账号自动归属当前登录老师；门店账号这里是可选老师。它不会改变充值对象。'),
        ((26,454,480,62),'充值次数填实际购买次数','例：买 10 次就填 10，不是填金额。截图中的数字是演示，请按实际购买情况填写。'),
        ((26,558,480,64),'留言按真实业务填写','可选填写备注；不要用留言冒充客户已授权人脸，或把另一位老师的客户档案当作购买者。'),
    ])
    g.band('充值选真实顾客，不能充值到老师本人客户档案','充值不重新扫现场人脸；但当前仍需已有可以确认的真实客户档案。只有姓名生日、未建档成功时不能继续。')

    g.start('06 提交充值后，等待总部审核','往下滑到表单底部。产品赠予是可选项；没有赠品就不填。')
    s=Screen(g,'new-end')
    notes(g,s,[
        ((28,334,478,60),'再核对充值次数','本例为 10 次。确认真实顾客、项目与次数一致，再进行最后提交。'),
        ((11,680,510,273),'赠品有就填，没有就留空','实际赠予产品才选择并填写数量；加号可继续添加其他赠品。无赠品无需为提交凑一项。'),
        ((141,984,251,60),'点击“提交充值申请”','提交只是生成待审充值单。网络结果不确定时先核对原申请，不反复点出多张单。'),
    ])
    g.band('总部审核通过后，顾客购买次数才生效','独立示例：客户该项目 0 → 10 次；老师体验额度不变。待审核不等于已经有可核销余额。')

    g.start('07 正常核销：使用顾客购买次数','愿意露脸、已充值通过：办理 → 核销办理，选真实顾客档案。')
    s=Screen(g,'normal-project')
    notes(g,s,[
        ((26,245,480,62),'选客户有剩余次数的项目','本例该客户剩余 10 次；确认项目就是本次实际服务项目。'),
        ((26,350,480,62),'自行填写本次核销次数','本例实际核销 1 次就填 1；允许 1-999 的正整数，同时不能超过当前显示的客户余额。'),
        ((26,454,480,62),'业务老师与扫脸对象分开','当前林老师办理；所选客户仍是王女士。所以后面扫王女士，不因为老师自动绑定就改扫老师。'),
        ((26,527,480,52),'核对客户剩余次数','正常核销成功后从客户购买次数扣本次填写数量，不扣老师体验额度。'),
    ])
    g.band('正常核销示例：客户 10 → 9 次；老师体验额度不变','拍照、人脸通过还不是扣次完成；设备确认启动且成功落单后，再核对工单与客户余额。')

    g.start('08 先现场拍档案本人，再验证人脸','正常核销与体验核销共用此页面；此截图处于尚未拍照、尚未授权状态。')
    s=Screen(g,'normal-end')
    notes(g,s,[
        ((44,340,445,366),'镜头前站所选档案本人','选王女士就拍王女士；选林老师本人档案就拍林老师本人。人脸与档案一对一核验。'),
        ((46,720,443,56),'先点“打开摄像头”拍照','按现场真实情况拍摄。未拍照时下方验证按钮呈灰色是正常状态；不要照着灰色按钮反复点。'),
        ((141,807,251,60),'拍完后点“用该照片验证客户”','等待质量、活体和身份比对通过。没有通过就不能获得扫码设备资格。'),
        ((141,984,251,60),'通过后点“开始设备核销”','人脸通过后才进入下一页设备窗口。未验证时按钮禁用；本页没有成功扣次的含义。'),
    ])
    g.band('先选门店 → 选档案 → 拍档案本人 → 验证 → 扫设备二维码','体验也使用这条顺序。区别是正常核销扣顾客，体验核销扣当前登录老师的额度。')

    g.start('09 在有效时间内，扫码并连接设备','这是实际设备窗口的演示状态截图；没有执行人脸验证、设备授权或真实开机。')
    s=Screen(g,'normal-ble-window')
    notes(g,s,[
        ((40,704,231,29),'注意资格剩余时间','人脸验证通过后资格共 90 秒；窗口显示当前剩余秒数。仅看到倒计时不代表已扣次。'),
        ((40,750,451,80),'核对项目、类型和次数','与本次服务一致再连接。项目或设备不匹配时先停下核对，不用其他项目强行开机。'),
        ((40,846,451,104),'查看连接状态和提示','按实际提示操作；截图的“演示状态”不是一次真实成功服务，也不是人脸或设备验收凭证。'),
        ((141,966,251,64),'点击“扫码设备二维码／开启蓝牙”','按提示扫码、连接，等待设备启动和工单结果。结果待确认时恢复原单，不重复扫码或另建一单。'),
    ])
    g.band('设备启动、工单完成后，再核对谁被扣次','正常核销扣所选顾客余额；体验核销扣登录老师额度。验证通过、窗口打开都不能代替最终工单。')

    g.start('10 顾客愿意露脸，只体验不充值','顾客本人资料＋本人脸建档 → 老师账号 → 办理 → 体验核销。')
    s=Screen(g,'experience-project')
    notes(g,s,[
        ((26,245,480,62),'选老师有体验额度的项目','列表读取当前登录老师已经配置且还有次数的体验项目，不是读取顾客购买次数。'),
        ((26,350,480,62),'填写实际体验次数','本例实际体验 1 次填 1；不能超过该老师、该项目当前可用额度。'),
        ((26,454,480,62),'确认当前登录的业务老师','扣当前登录林老师，不是扣顾客，也不是扣另一位老师。门店、总部不能办理体验核销。'),
        ((26,527,480,52),'之后仍扫所选顾客本人','这条路线选王女士档案，所以拍王女士，再按第 8-9 页验证并扫码。没有充值，不需要补录扣顾客。'),
    ])
    g.band('体验示例：老师额度 50 → 49 次；顾客购买余额不变','体验单的客户栏是所选顾客，业务老师是当前登录老师，两者不要混淆。')

    g.start('11 顾客不愿露脸：选老师本人档案体验','先按第 3 页建立老师本人的独立客户档案；此页演示选林老师本人。')
    s=Screen(g,'teacher-customer-confirm')
    notes(g,s,[
        ((28,300,478,60),'仍然选择本次实际门店','老师本人客户档案与当前服务必须在同一家门店。不要选了别店老师档案继续开机。'),
        ((45,515,444,59),'这里选择“老师本人”的客户档案','注意这里客户栏不是王女士。姓名、生日和留存照都应属于林老师本人。'),
        ((47,617,441,135),'后面镜头拍林老师本人','因为选的是林老师本人的档案。演示头像仅为截图占位；实际核验仍使用该档案本人的真实人脸。'),
        ((142,762,249,59),'确认后按体验流程开机','按第 10 页选体验项目、填次数，再按第 8-9 页扫老师本人并扫码。扣当前登录老师体验额度。'),
    ])
    g.band('只做体验到这里结束：不再提交顾客补录','这张体验单的客户栏记老师本人；不会自动生成拒绝露脸顾客的个人档案或个人体验历史。')

    g.start('12 顾客已充值：服务后切回顾客补录','前提：真实顾客已有可确认档案、充值已通过；老师档案体验开机已另形成一张单。')
    s=Screen(g,'supplement-project')
    notes(g,s,[
        ((26,249,480,62),'先重新选择真实顾客和实际项目','进入“办理 → 补录核销”，先选王女士，不继续用林老师本人客户档案。这里是客户剩余次数。'),
        ((26,354,480,62),'填写顾客实际消费次数','本例本次服务 1 次就填 1。不是为了抵回老师体验额度而随意填写数量。'),
        ((26,458,480,62),'业务老师按当前账号归属','老师账号自动绑定本人；门店账号可选业务老师。此项不把扣次对象改成老师。'),
        ((26,627,480,66),'留言写真实服务与对应体验单号','可写“实际服务日期、项目、次数；关联体验单号：真实编号”。没有真实编号不要编造，也不会自动关联两张单。'),
    ])
    g.band('两张单、两类扣次：体验扣老师，补录通过后扣顾客','补录不会自动返还老师体验额度，不会自动合并体验单；两笔可能分别计入体验与正常核销统计。',True)

    g.start('13 提交补录：总部通过才扣顾客次数','补录页面没有拍照、1:1 验证或扫码连接设备步骤，提交时不扣次数。')
    s=Screen(g,'supplement-end')
    notes(g,s,[
        ((26,250,480,62),'再次核对实际消费项目','客户与项目必须对应真实服务；不要因老师体验项目相同就省略重新确认顾客。'),
        ((26,354,480,62),'再次核对实际消费次数','本例 1 次；总部通过时会重新检查客户该项目余额，不足时不能通过扣次。'),
        ((26,627,480,66),'保留真实说明供总部核对','不要写“已自动抵回老师额度”等不存在的结果。审核时以真实工单和消费事实为准。'),
        ((141,983,251,60),'点“提交核销申请”，等审核','待审、驳回都不扣客户次数；审核通过才扣客户，之后按正常核销计入查询与统计。补录本身不开机。'),
    ])
    g.band('独立示例：客户 10 → 9 次；本次补录不再扣老师额度','前一张体验单已经扣过老师 1 次，这 1 次不会因补录通过自动返还。分别核对两张工单。')

    g.start('14 四条路线与扣次，一页核对','第一步都从顾客真实姓名、生日开始；以下按现有已实现功能说明。','路线与限制速查')
    routes=[
        ('愿意露脸＋愿意充值','顾客姓名生日 → 顾客本人拍照授权、建档 → 充值通过 → 正常核销','选顾客档案，扫顾客本人，扣顾客购买次数。'),
        ('愿意露脸＋只体验','顾客姓名生日 → 顾客本人拍照授权、建档 → 老师办理体验核销','选顾客档案，扫顾客本人，扣当前登录老师体验额度。'),
        ('不愿本次扫脸＋已充值','真实顾客已有档案且充值通过 → 老师本人档案体验开机 → 顾客补录','先扫老师、扣老师体验额度；补录通过后另扣顾客购买次数。'),
        ('不愿露脸＋只体验','记录顾客提供的姓名生日 → 老师本人独立档案 → 体验核销开机','不为拒绝者代填人脸授权；体验单客户栏记老师本人。'),
    ]
    y=146
    for title,flow,result in routes:
        g.box(32,y,W-64,104)
        g.text(title,45,y+11,W-90,12,BROWN,True)
        g.text(flow,45,y+37,W-90,10.5,INK,True)
        g.text(result,45,y+71,W-90,10,MUTED)
        y+=116
    g.box(32,622,W-64,89,'#fff0ee',None)
    g.text('只有姓名、生日的新顾客：当前仍无法保存完整档案',45,634,W-90,12,RED,True)
    g.text('目前建档和后续确认客户仍要求人脸档案及照片。拒绝录脸者的姓名生日可以先填写，但不能把未保存的表单称作建档成功；也不能凭这两项直接完成客户充值、补录。是否增加无脸建档功能，需另行确认。',45,661,W-90,10,MUTED,leading=15)
    g.band('人脸跟随档案；体验额度跟随当前登录老师','上述截图来自官方开发者工具实际运行的现有页面；演示姓名、生日、头像与倒计时均不是真实客户或验收记录。')


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--output',type=Path,default=ROOT/'output/pdf/lusizhuoer-customer-operations-guide.pdf')
    p.add_argument('--regular-font',type=Path,default=Path('/System/Library/Fonts/STHeiti Light.ttc'))
    p.add_argument('--bold-font',type=Path,default=Path('/System/Library/Fonts/STHeiti Medium.ttc'))
    args=p.parse_args();args.output.parent.mkdir(parents=True,exist_ok=True)
    g=Guide(args.output,args.regular_font,args.bold_font);build(g);g.finish()
    print(f'{args.output}\npages={g.page}; source-based native screenshots with PDF-only annotations')


if __name__=='__main__':main()
