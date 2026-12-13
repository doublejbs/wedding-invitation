// 신청곡(SongRequest.html)을 구글 시트에 한 줄씩 기록하는 Apps Script 웹 앱 (docs/SectionsSpec.md 2-8).
// 배포 방법
// 1. 구글 시트를 새로 만들고 메뉴에서 확장 프로그램 → Apps Script를 연다.
// 2. 기본 코드를 지우고 이 파일 내용을 그대로 붙여 넣은 뒤 저장한다.
// 3. 배포 → 새 배포 → 유형 "웹 앱", 실행 계정 "나", 액세스 권한 "모든 사용자"로 배포하고 권한을 허용한다.
// 4. 나온 웹 앱 URL(…/exec)을 docs/cover-studies/SongRequest.html 의 SONGS_ENDPOINT 에 넣는다.
// 코드를 고친 뒤에는 배포 관리에서 같은 배포의 버전을 새로 올려야 반영된다(URL은 그대로).
// 같은 곡을 여러 번 보내도 모두 한 줄씩 남는다(신청곡은 덮어쓰지 않는다).
// doGet은 청첩장의 신청곡 벽에 최근 곡 목록을 준다(곡 제목과 가수만, 받은 시각과 보내는 분은 주지 않는다).

const SHEET_NAME = '신청곡';
const HEADERS = ['받은 시각', '곡 제목', '가수', '보내는 분'];
const LOCK_WAIT_MS = 10000;
const MAX_TEXT_LENGTH = 100;
const LIST_LIMIT = 60;

// Trimmed, inner runs of whitespace folded to one space (the page sends values the same way).
const normalizeText = (value) => {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
};

// The sheet is shared with the couple, so values are kept short and never start like a formula.
const cleanText = (value) => {
  const text = normalizeText(value).slice(0, MAX_TEXT_LENGTH);

  return /^[=+\-@]/.test(text) ? `'${text}` : text;
};

const getSheet = () => {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = spreadsheet.getSheetByName(SHEET_NAME) ?? spreadsheet.insertSheet(SHEET_NAME);

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  }

  return sheet;
};

const respond = (body) => {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
};

// Exception to the arrow-function rule: Apps Script finds web app entry points (doPost, doGet) by scanning
// for function declarations; a const arrow function is not reliably picked up as the doPost handler.
function doPost(e) {
  const lock = LockService.getScriptLock();

  try {
    const payload = JSON.parse(e && e.postData ? e.postData.contents : '{}');

    // A song needs a title; artist and sender may be empty.
    if (!normalizeText(payload.title)) {
      return respond({ ok: false, error: 'invalid' });
    }

    // Two guests sending at once must not both write the same next row.
    lock.waitLock(LOCK_WAIT_MS);
    getSheet().appendRow([new Date(), cleanText(payload.title), cleanText(payload.artist), cleanText(payload.from)]);

    return respond({ ok: true });
  } catch (error) {
    return respond({ ok: false, error: String(error) });
  } finally {
    lock.releaseLock();
  }
}

// The wall on the invitation: the newest LIST_LIMIT songs first, title and artist only (no time, no sender).
// Display values, so a title kept as text with a leading ' comes back as the guest wrote it.
function doGet() {
  try {
    const sheet = getSheet();
    const rowCount = sheet.getLastRow() - 1;

    if (rowCount <= 0) {
      return respond({ ok: true, songs: [] });
    }

    const count = Math.min(rowCount, LIST_LIMIT);
    const rows = sheet.getRange(sheet.getLastRow() - count + 1, 2, count, 2).getDisplayValues();
    const songs = rows
      .reverse()
      .map(([title, artist]) => ({ title, artist }))
      .filter((song) => song.title);

    return respond({ ok: true, songs });
  } catch (error) {
    return respond({ ok: false, error: String(error) });
  }
}
