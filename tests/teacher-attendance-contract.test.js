"use strict";

const assert = require("node:assert/strict");
const fs = require("./helpers/presentation-source");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const migration = read("database/migrations/075_teacher_attendance.sql");
const consoleSql = read("database/cloudbase-console/075-01-teacher-attendance.sql");
const twoPunchMigration = read("database/migrations/078_teacher_two_punch_attendance.sql");
const twoPunchConsoleSql = read("database/cloudbase-console/078-01-teacher-two-punch-attendance.sql");
const addressMigration = read("database/migrations/081_teacher_attendance_readable_address.sql");
const addressConsoleSql = read("database/cloudbase-console/081-01-teacher-attendance-readable-address.sql");
const teacherCreate = read("cloudfunctions/teacherCreate/index.js");
const face = read("cloudfunctions/faceRecognition/index.js");
const staff = read("cloudfunctions/staffAccount/index.js");
const app = JSON.parse(read("miniprogram-app/miniprogram/app.json"));
const attendanceJs = read("miniprogram-app/miniprogram/pages/attendance/index.js");
const attendanceWxml = read("miniprogram-app/miniprogram/pages/attendance/index.wxml");
const attendanceWxss = read("miniprogram-app/miniprogram/pages/attendance/index.wxss");
const trackingJs = read("miniprogram-app/miniprogram/pages/attendance-tracking/index.js");
const trackingWxml = read("miniprogram-app/miniprogram/pages/attendance-tracking/index.wxml");
const trackingWxss = read("miniprogram-app/miniprogram/pages/attendance-tracking/index.wxss");
const workCalendarJs = read("miniprogram-app/miniprogram/pages/work-calendar/index.js");
const workCalendarWxml = read("miniprogram-app/miniprogram/pages/work-calendar/index.wxml");
const camera = read("miniprogram-app/miniprogram/components/camera-capture/index.js");
const cameraWxml = read("miniprogram-app/miniprogram/components/camera-capture/index.wxml");
const cameraWxss = read("miniprogram-app/miniprogram/components/camera-capture/index.wxss");
const businessTime = require(path.join(root, "miniprogram-app", "miniprogram", "services", "business-time.js"));

assert.equal(consoleSql, migration, "075 CloudBase SQL must exactly match the canonical migration");
assert.equal(twoPunchConsoleSql, twoPunchMigration, "078 CloudBase SQL must exactly match the canonical migration");
assert.equal(addressConsoleSql, addressMigration, "081 CloudBase SQL must exactly match the canonical migration");
assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.teacher_attendance_face_profiles/);
assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.teacher_attendance_records/);
const recordTable = migration.slice(
  migration.indexOf("CREATE TABLE IF NOT EXISTS public.teacher_attendance_records"),
  migration.indexOf("CREATE INDEX IF NOT EXISTS idx_teacher_attendance_records")
);
assert.doesNotMatch(recordTable, /photo|image|file_id/i,
  "clock-in records must never contain a photo or image reference");
assert.match(recordTable, /UNIQUE \(staff_account_id, attendance_date\)/,
  "each teacher account may have only one immutable daily clock-in");
assert.match(migration, /BEFORE INSERT OR UPDATE OR DELETE ON public\.teacher_attendance_records/,
  "the database must guard the immutable attendance ledger");
assert.match(twoPunchMigration, /attendance_type IN \('CLOCK_IN', 'CLOCK_OUT'\)/);
assert.match(twoPunchMigration, /UNIQUE \(staff_account_id, attendance_date, attendance_type\)/,
  "each teacher account may have one immutable punch of each type per day");
assert.match(twoPunchMigration, /clock-out requires an existing same-day clock-in/,
  "the database must reject clock-out before clock-in");
assert.match(twoPunchMigration, /SET attendance_type = 'CLOCK_IN'/,
  "legacy attendance rows must remain available as clock-in records");
assert.match(addressMigration, /ADD COLUMN IF NOT EXISTS place_name VARCHAR\(160\)/);
assert.match(addressMigration, /ADD COLUMN IF NOT EXISTS formatted_address VARCHAR\(500\)/);
assert.match(addressMigration, /ADD COLUMN IF NOT EXISTS address_provider VARCHAR\(24\)/);
assert.doesNotMatch(addressMigration, /verification_records|ble_|face_request_id/i,
  "readable attendance addresses must not touch verification or BLE records");

assert.match(teacherCreate, /const FUNCTION_VERSION = "teacher-create-v11"/);
assert.match(teacherCreate, /event\.consent !== true[\s\S]*cleanImage\(event\.imageBase64\)/);
assert.match(teacherCreate, /api\.CreatePerson\(/,
  "teacher creation must create the dedicated attendance identity");
assert.match(teacherCreate, /INSERT INTO public\.teacher_attendance_face_profiles/,
  "teacher creation must atomically bind that identity to the new teacher");
assert.match(teacherCreate, /profile_photo_file_id/,
  "only the consented attendance enrollment photo is privately retained");

assert.match(face, /const FUNCTION_VERSION = PHOTO_ONLY_FUNCTION \? "v14" : "v167"/);
const clockInStart = face.indexOf("async function clockInTeacherAttendance");
const clockInEnd = face.indexOf("// Normal and teacher-gift EXPERIENCE", clockInStart);
const clockIn = face.slice(clockInStart, clockInEnd);
assert.match(clockIn, /activeTeacherCaller\(\)[\s\S]*requireTeacherPhotoAttendanceSchema\(\)/);
assert.doesNotMatch(clockIn, /inspectFaceImage|inspectLiveness|VerifyFace|faceClient\(/);
assert.match(clockIn, /attendance_method[\s\S]*'PHOTO'[\s\S]*NULL, NULL, NULL, NULL/);
assert.match(clockIn, /accuracy[\s\S]*500/);
assert.match(clockIn, /teacher_attendance_records/);
assert.match(clockIn, /attendanceType\(event\.attendanceType\)/);
assert.match(clockIn, /ATTENDANCE_CLOCK_IN_REQUIRED/,
  "clock-out must be rejected before expensive face verification if clock-in is absent");
assert.match(clockIn, /ON CONFLICT \(staff_account_id, attendance_date, attendance_type\)/);
assert.match(clockIn, /prepareAttendancePhoto[\s\S]*uploadVerificationPhotoObject[\s\S]*photo_object_ref/,
  "clock-in retains the same verified capture as private timestamped evidence");
assert.match(face, /action === "clockInTeacherAttendance"/);
assert.match(face, /action === "resolveTeacherAttendanceLocation"/);
assert.match(face, /TENCENT_MAP_KEY[\s\S]*HERE_GEOCODING_API_KEY/,
  "attendance location labels must support mainland and overseas reverse geocoding");
assert.match(face, /signAttendanceLocation[\s\S]*verifiedAttendanceAddressToken/,
  "readable location text must be server-signed before immutable attendance insertion");
assert.match(clockIn, /place_name, formatted_address, address_provider/,
  "the authoritative punch write must persist signed readable location text");

assert.match(staff, /const FUNCTION_VERSION = "v123"/);
assert.match(staff, /async function getOwnAttendanceMonth/);
assert.match(staff, /async function getHqAttendanceTrackingDay/);
assert.match(staff, /attendanceStatus = hasClockIn && hasClockOut \? "COMPLETE"/);
assert.match(staff, /clockInOnly, clockOutOnly, missing/);
assert.match(staff, /workDurationSeconds: attendanceStatus !== "COMPLETE"/,
  "work duration must exist only after both punches");
assert.match(staff, /async function getOwnTeacherWorkMonth/);
assert.match(staff, /action === "getOwnAttendanceMonth"/);
assert.match(staff, /action === "getOwnTeacherWorkMonth"/);
assert.match(staff, /action === "getHqAttendanceTrackingDay"/);

const subpackageRoots = new Set(app.subPackages.map((entry) => entry.root));
assert.equal(subpackageRoots.has("pages/attendance"), true);
assert.equal(subpackageRoots.has("pages/work-calendar"), true);
assert.equal(subpackageRoots.has("pages/attendance-tracking"), true);
assert.deepEqual(app.requiredPrivateInfos, ["getLocation"]);
assert.match(app.permission["scope.userLocation"].desc, /老师本人考勤打卡/);
assert.match(camera, /camera:\s*"front"/,
  "teacher enrollment and clock-in capture must request the front camera");
assert.match(attendanceJs, /requestLocation\("gcj02", true\)[\s\S]*requestLocation\("wgs84", false\)/,
  "clock-in must support both mainland GCJ-02 and overseas WGS-84 location results");
assert.match(attendanceJs, /ensureLocationPermission\(\)[\s\S]*getSystemSetting[\s\S]*getAppAuthorizeSetting[\s\S]*scope\.userLocation/,
  "location failures must distinguish system and mini-program authorization");
assert.match(attendanceJs, /requireLocationPrivacyAuthorization\(\)[\s\S]*wx\.requirePrivacyAuthorize/,
  "location collection must actively satisfy the WeChat privacy authorization gate");
assert.match(attendanceJs, /async function locate\(\)[\s\S]*await requireLocationPrivacyAuthorization\(\)[\s\S]*await ensureLocationPermission\(\)/,
  "privacy authorization must run before location scope authorization");
assert.match(attendanceJs, /function localDeviceTime\(\)/,
  "the teacher confirmation preview must use the phone timezone outside China");
assert.equal(businessTime.formatShanghaiTimestamp("2026-10-10T07:52:40.000Z"), "2026-10-10 15:52:40",
  "formal attendance timestamps returned in UTC must display as Beijing time");
assert.equal(businessTime.formatShanghaiTimestamp("2026-10-10T15:52:40+08:00"), "2026-10-10 15:52:40",
  "an explicit Shanghai timestamp must not be shifted twice");
assert.equal(businessTime.formatShanghaiTimestamp("2026-10-10T15:52:40"), "2026-10-10 15:52:40",
  "legacy timestamps without a zone must preserve their already-formatted wall time");
assert.match(attendanceJs, /formatShanghaiTimestamp\(row\.checkedInAt\)/,
  "the teacher attendance history must not display raw UTC as wall time");
assert.match(trackingJs, /formatShanghaiTimestamp\(row\.checkedInAt\)/,
  "HQ attendance tracking must use the same Beijing-time formatter");
assert.match(attendanceWxml, /手机当前时间[\s\S]*坐标类型[\s\S]*定位精度/,
  "the confirmation must identify the local preview and coordinate type");
assert.match(attendanceWxml, /附近地点[\s\S]*具体地址/,
  "teacher attendance must display readable location text before and after punching");
assert.match(attendanceWxml, /locationErrorCode[\s\S]*打开小程序权限设置[\s\S]*打开手机系统定位设置/,
  "location failures must expose a safe code and both relevant settings entries");
assert.match(attendanceWxml, /查看隐私保护指引[\s\S]*重新请求隐私授权/,
  "privacy denial must have an in-app recovery path instead of sending the teacher to phone settings");
assert.match(attendanceWxml, /重新请求定位授权[\s\S]*打开小程序权限设置/,
  "missing mini-program location scope must first be recreated instead of relying on a nonexistent settings row");
assert.doesNotMatch(attendanceJs, /右上角“…”→设置→打开“位置信息”/,
  "the client must not promise a fixed settings path before WeChat has created the location scope");
assert.match(attendanceJs, /onShow\(\)[\s\S]*_resumeLocationAfterSettings[\s\S]*prepareCheckIn\(\)/,
  "returning from phone settings must continue the same clock-in attempt");
assert.match(attendanceWxml, /打开小程序权限设置[\s\S]*permissionAction === 'system'[\s\S]*打开手机系统定位设置/,
  "system settings must only be offered for a diagnosed system-level location failure");
assert.match(attendanceJs, /openSystemLocationSettings\(\)[\s\S]*精确位置/,
  "the system-level recovery path must explain precise-location requirements");
assert.match(attendanceJs, /currentPlatform\([\s\S]*IPAD[\s\S]*IOS[\s\S]*ANDROID/,
  "phone and iPad platform metadata must be normalized");
assert.match(attendanceJs, /callFace\("clockInTeacherAttendance"/);
assert.match(attendanceJs, /attendanceType,[\s\S]*requestId\(this\.data\.serverToday, attendanceType\)/,
  "clock-in and clock-out must use separately idempotent requests");
assert.match(attendanceJs, /async prepareCheckIn\(\)[\s\S]*await locate\(\)/,
  "teacher must read the current location before face verification");
assert.match(attendanceJs, /callFace\("resolveTeacherAttendanceLocation"[\s\S]*locationToken/,
  "teacher confirmation must automatically resolve and retain a signed nearby location");
assert.match(attendanceJs, /confirmCheckInContext\(\)[\s\S]*checkInStage: "photo"/,
  "teacher must explicitly confirm time and location before the camera stage");
assert.match(attendanceJs, /120000/,
  "a confirmed location must expire instead of being reused indefinitely");
assert.match(attendanceWxml, /获取\{\{selectedAttendance\.clockIn \? '下班' : '上班'\}\}打卡时间地点[\s\S]*确认时间地点[\s\S]*提交\{\{pendingAttendanceLabel\}\}/,
  "the visible teacher flow orders location confirmation before photo submission");
assert.match(attendanceWxml, /最终打卡时间以服务端记录为准/,
  "the confirmation preview must not replace authoritative server time");
assert.match(attendanceWxml, /同意保存本次打卡照片[\s\S]*仅本人和总部可查看/);
assert.doesNotMatch(attendanceWxml, /验证人脸并提交/);
assert.doesNotMatch(attendanceJs, /if \(!this\.data\.faceEnrolled\)/,
  "photo attendance must not require an enrolled face");
assert.match(attendanceWxml, /photo-only="\{\{true\}\}"/);
assert.equal((attendanceWxml.match(/<button/g) || []).length, (attendanceWxml.match(/class="button-label"/g) || []).length,
  "every attendance button must use an explicit label layer so iOS does not offset raw button text");
assert.match(attendanceWxss, /\.location-button \{[^}]*height: 74rpx;[^}]*display: flex;[^}]*align-items: center;[^}]*justify-content: center;/s,
  "attendance secondary actions must center their label in a fixed-height control");
assert.match(attendanceWxss, /\.button-label \{[^}]*line-height: 1\.2;[^}]*translateY\(-1rpx\);/s,
  "attendance labels must compensate for the iOS WeChat text baseline");
assert.equal((cameraWxml.match(/<button/g) || []).length, (cameraWxml.match(/class="button-label"/g) || []).length,
  "the shared camera component must center every capture action label");
assert.match(cameraWxss, /\.buttons button \{[^}]*height: 82rpx;[^}]*display: flex;[^}]*align-items: center;[^}]*justify-content: center;/s,
  "shared camera actions must use the same explicit vertical-centering geometry");
assert.match(attendanceWxml, /<map[\s\S]*openLocation/);
assert.match(trackingJs, /callStaff\("getHqAttendanceTrackingDay"/);
assert.match(trackingWxml, /完整打卡[\s\S]*仅上班打卡[\s\S]*仅下班打卡[\s\S]*未打卡/);
assert.match(trackingJs, /this\.data\.rows\.find/,
  "punch details must remain available in every tracking group");
assert.doesNotMatch(trackingWxml, /scroll-x|<scroll-view/);
assert.doesNotMatch(trackingWxml.split('class="modal-backdrop"')[0], /phone|老师电话/);
assert.match(trackingWxml, /class="modal-backdrop"[\s\S]*\.phone/);
assert.match(trackingWxml, /class="tracking-row tracking-head"/);
assert.match(trackingWxss, /\.tracking-row \{[^}]*display: grid;[^}]*minmax\(0,/);
assert.match(trackingWxss, /\.tracking-row > text \{[^}]*font-size: 24rpx/);
assert.match(trackingWxss, /@media \(min-width: 700px\)[\s\S]*?\.tracking-row > text \{[^}]*font-size: 14px/);
assert.doesNotMatch(trackingWxml, /teacher-card|teacher-row/);
assert.match(trackingWxml, /<map[\s\S]*openLocation/);
assert.match(trackingWxml, /老师姓名[\s\S]*上班时间[\s\S]*下班时间[\s\S]*工作时长/);
assert.match(trackingWxml, /item.teacherName[\s\S]*上班详情[^>]*data-kind="clockIn" bindtap="openDetail"[\s\S]*下班详情[^>]*data-kind="clockOut" bindtap="openDetail"[\s\S]*item.workDurationText/);
assert.doesNotMatch(trackingWxml, /人脸档案/,
  "the retired face-profile result column must not displace the seven attendance fields");
assert.match(trackingWxml, /detail\.teacherName[\s\S]*detail\.phone[\s\S]*detail\.attendance\.checkedTime[\s\S]*<map/,
  "each punch detail must identify the teacher, phone, exact time and map");
assert.match(trackingWxml, /附近地点[\s\S]*具体地址[\s\S]*<map/,
  "HQ punch details show place and address followed by the recorded map");
assert.doesNotMatch(trackingWxml, /经纬度|coordinateText/,
  "completed punch details hide numeric coordinates, not the map location");
assert.match(trackingWxml, /打卡时间（北京时间）/,
  "attendance detail must state the timezone instead of showing an ambiguous clock value");
assert.equal((trackingWxml.match(/<button/g) || []).length, (trackingWxml.match(/class="button-label"/g) || []).length,
  "every HQ attendance action must use the same iOS-safe centered label layer");
assert.match(trackingWxss, /\.map-button \{[^}]*height: 74rpx;[^}]*display: flex;[^}]*align-items: center;[^}]*justify-content: center;/s,
  "the attendance detail map action must be vertically centered");
assert.match(workCalendarJs, /callStaff\("getOwnTeacherWorkMonth"/);
assert.match(workCalendarWxml, /考勤月历[\s\S]*日报月历/);
assert.match(workCalendarWxml, /办理上班打卡[\s\S]*办理下班打卡/);
assert.match(workCalendarWxml, /填写今日日报/);
assert.match(workCalendarWxml, /<month-selector[^>]*bindchange="chooseMonth"/);
assert.doesNotMatch(workCalendarWxml, /bindtap="changeMonth"|fields="month"/);
assert.match(workCalendarWxml, /<punch-tabs[^>]*bindchange="choosePunch"/);
assert.match(workCalendarWxml, /未入职/);

console.log("teacher attendance contract: PASS");
