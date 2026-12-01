# 개인정보 처리방침 (Privacy Policy)

**최종 수정일:** 2026년 12월 1일
**버전:** 1.3.2

---

## 한국어

### 1. 수집하는 정보

**치지직 시간표** 확장 프로그램과 웹 버전은 다음과 같은 정보를 수집합니다:

#### 자동으로 생성되는 정보
- **익명 사용자 ID**: Firebase 익명 인증을 통해 자동 생성되는 고유 식별자
- **시간표 업로드 기록**: 사용자가 업로드한 시간표 정보 (이미지 URL, 채널 ID, 업로드 시간)
- **투표 기록**: 좋아요/싫어요 투표 내역
- **신고 기록**: 잘못된 시간표 신고 내역 (신고 사유, 사용자가 직접 적은 내용 포함)
- **그룹 제보 기록**: 스트리머 그룹 정보 정정 제보 (제보 유형, 관련 채널 ID, 사용자가 직접 적은 설명)

#### 사용자의 기기에만 저장되는 정보
다음 정보는 브라우저 저장소에만 보관되며 서버로 전송하지 않습니다.
- 최근 본 채널과 고정한 채널 목록
- 확장 프로그램 설정 (라이브 화면 버튼 표시, 외부 사이트 업로드 설정 등)
- 빠른 표시를 위한 시간표 캐시

#### 외부 사이트 업로드 (선택 기능)
사용자가 설정에서 직접 켠 경우에만 동작합니다. 사용자가 고른 이미지의 주소만 시간표로 저장하며, 방문한 페이지의 내용이나 방문 기록은 수집하지 않습니다.

#### 웹 버전
확장 프로그램과 같은 기능을 휴대폰 등 웹 브라우저에서 쓸 수 있는 웹 버전(https://chzzk-timetable.pages.dev)입니다. 수집하는 정보와 쓰임은 확장 프로그램과 같고, 다음이 다릅니다.
- 익명 계정은 확장 프로그램과 별개로, 웹 브라우저마다 따로 만들어집니다.
- 최근 본 채널, 고정한 채널, 시간표 캐시는 그 브라우저의 저장소(localStorage)에만 보관합니다.
- 채널 정보·채널 검색·다시보기 정보는 Cloudflare에서 실행되는 중계 서버를 거쳐 치지직에 요청합니다. 중계 서버는 요청 내용(채널 ID, 검색어)을 저장하지 않습니다.
- 홈 화면에 추가한 뒤 다른 앱에서 공유하거나 붙여 넣은 링크·이미지 주소는 기기 안에서 처리합니다. 카페·X 글 주소는 글 속 이미지를 찾기 위해 중계 서버를 거쳐 해당 서비스에 요청하며, 중계 서버는 이 주소를 저장하지 않습니다. 사용자가 등록을 누른 이미지 주소만 시간표로 저장합니다.
- 클립보드: 브라우저에서 허용한 경우에만, 앱을 열 때 복사해 둔 내용이 이미지·카페·X 주소인지 기기 안에서 확인해 등록을 제안합니다. 복사한 내용은 서버로 보내지 않으며(카페·X 글은 '찾기'를 눌렀을 때만 위와 같이 요청), 제안 띠의 '자동 확인 끄기'로 끌 수 있습니다.
- 북마클릿: 사용자가 직접 만든 북마크를 누르면, 그때 보고 있던 글의 이미지 주소·제목·글 주소를 모아 웹 앱 주소의 # 뒤에 담아 넘깁니다. 이 내용은 서버로 보내지 않고 기기 안에서만 처리하며, 네이버 로그인 정보는 읽거나 보내지 않습니다. 공유·북마클릿으로 받은 이미지를 등록하면 그 글의 카페(또는 X 계정)와 채널을 이 기기에만 기억해 다음에 같은 곳의 글을 받을 때 제안합니다.

#### 수집하지 않는 정보
- 이메일 주소
- 실명
- 전화번호
- 기타 개인 식별 가능 정보

### 2. 정보 사용 목적

수집된 정보는 다음 목적으로만 사용됩니다:

- 시간표 데이터 저장 및 표시
- 중복 투표 방지
- 잘못된 시간표 관리 및 검증
- 스트리머 그룹 정보 정리
- 서비스 품질 향상

### 3. 정보 저장 및 보안

- 모든 데이터는 **Google Firebase Firestore**에 암호화되어 저장됩니다
- Firebase는 Google Cloud Platform의 보안 인프라를 사용합니다
- 사용자 인증 정보는 로컬 브라우저에만 저장됩니다

### 4. 정보 공유

- 수집된 정보는 **제3자와 공유하지 않습니다**
- 법적 요구가 있는 경우를 제외하고 외부에 제공하지 않습니다

### 5. 사용자 권리

사용자는 다음과 같은 권리를 가집니다:

- **삭제권**: 본인이 업로드한 시간표를 언제든 삭제할 수 있습니다
- **접근권**: 확장 프로그램이나 웹 버전의 '내 계정'에서 본인의 계정 ID를 확인할 수 있습니다
- **철회권**: 확장 프로그램을 제거하거나, 웹 버전의 사이트 데이터를 삭제해 서비스 사용을 중단할 수 있습니다

**⚠️ 계정 ID 안전성:**
각 기기마다 고유한 익명 계정 ID가 자동으로 생성됩니다. 이 ID는 다른 사람에게 노출되어도 안전하며, 계정 복원이나 다른 기기에서의 로그인에 사용할 수 없습니다. 브라우저 데이터 삭제 시 계정이 초기화되며 복구할 수 없습니다.

### 6. 데이터 보관 기간

- 활성 시간표: 사용자가 삭제하거나 관리자가 제거할 때까지
- 삭제된 시간표: 소프트 삭제 후 관리자 승인 시 영구 삭제
- 투표 기록: 로컬 브라우저 캐시에 보관

### 7. 쿠키 및 추적 기술

치지직 시간표(확장 프로그램 · 웹 버전)는:
- **쿠키를 사용하지 않습니다**
- **사용자 추적을 하지 않습니다**
- **광고를 표시하지 않습니다**

### 8. 제3자 서비스

치지직 시간표는 다음 서비스를 사용합니다:

- **Google Firebase**: 데이터 저장 및 인증
  - [Firebase 개인정보 처리방침](https://firebase.google.com/support/privacy)
- **Chzzk API**: 채널 정보·채널 검색·다시보기 정보 조회
  - [네이버 개인정보 처리방침](https://policy.naver.com/policy/privacy.html)
- **Cloudflare**: 웹 버전 호스팅과 치지직 API 중계
  - [Cloudflare 개인정보 처리방침](https://www.cloudflare.com/privacypolicy/)

### 9. 아동 개인정보 보호

이 서비스는 만 14세 미만 아동을 대상으로 하지 않으며, 의도적으로 아동의 개인정보를 수집하지 않습니다.

### 10. 개인정보 처리방침 변경

개인정보 처리방침이 변경될 경우:
- 확장 프로그램 업데이트를 통해 공지
- 중요한 변경사항은 별도 안내

### 11. 문의

개인정보 처리방침에 대한 문의사항:
- **GitHub Issues**: https://github.com/Wd-70/chzzk-timetable/issues
- **이메일**: kjk7052@gmail.com

---

## English

### 1. Information We Collect

The **Chzzk Timetable** extension and web version collect the following information:

#### Automatically Generated Information
- **Anonymous User ID**: Unique identifier automatically generated through Firebase anonymous authentication
- **Timetable Upload Records**: Information about timetables uploaded by users (image URL, channel ID, upload time)
- **Voting Records**: Like/dislike voting history
- **Report Records**: Records of reported incorrect timetables (including the reason and any text written by the user)
- **Group Report Records**: Reports correcting streamer group information (report type, related channel IDs, and the description written by the user)

#### Information Stored Only on Your Device
The following is kept only in your browser storage and is never sent to our servers.
- Recently viewed and pinned channels
- Extension settings (live page button, external upload settings, etc.)
- Timetable cache for faster display

#### External Site Upload (Optional Feature)
Works only when you turn it on in settings. Only the address of the image you choose is saved as a timetable; the content of the pages you visit and your browsing history are not collected.

#### Web Version
The web version (https://chzzk-timetable.pages.dev) offers the same features in any web browser, including on phones. It collects and uses the same information as the extension, with these differences.
- A separate anonymous account is created for each web browser, independent of the extension.
- Recently viewed and pinned channels and the timetable cache are kept only in that browser's storage (localStorage).
- Channel information, channel search and replay lookups are sent to Chzzk through a relay running on Cloudflare. The relay does not store request contents (channel IDs, search keywords).
- After adding it to your home screen, links or image addresses shared from other apps or pasted are processed on your device. For Cafe or X post links, the post is requested through the relay to find its images; the relay does not store these links. Only the image address you choose to register is saved as a timetable.
- Clipboard: only if you allow it in your browser, the app checks on your device whether the copied text is an image, Cafe or X link when it opens, and offers to register it. Copied text is not sent to any server (a Cafe or X link is requested as above only when you tap "Find"), and you can turn this off with "Turn off auto check".
- Bookmarklet: when you tap the bookmark you created, it collects the image addresses, title and address of the post you are viewing and passes them after the # in the web app address. This data is not sent to any server and is processed only on your device; your Naver login information is never read or sent. When you register an image received by sharing or the bookmarklet, the post's Cafe (or X account) and the channel are remembered on this device only, to suggest that channel next time.

#### Information We Don't Collect
- Email addresses
- Real names
- Phone numbers
- Other personally identifiable information

### 2. How We Use Information

Collected information is used only for:

- Storing and displaying timetable data
- Preventing duplicate voting
- Managing and verifying incorrect timetables
- Keeping streamer group information accurate
- Improving service quality

### 3. Data Storage and Security

- All data is stored encrypted in **Google Firebase Firestore**
- Firebase uses Google Cloud Platform's security infrastructure
- User authentication information is stored only in the local browser

### 4. Information Sharing

- Collected information is **not shared with third parties**
- Not provided externally except when legally required

### 5. User Rights

Users have the following rights:

- **Right to Delete**: Delete your uploaded timetables at any time
- **Right to Access**: View your account ID under "My account" in the extension or the web version
- **Right to Withdraw**: Stop using the service by removing the extension or clearing the web version's site data

**⚠️ Account ID Safety:**
A unique anonymous account ID is automatically generated for each device. This ID is safe to expose to others and cannot be used for account restoration or logging in from other devices. If you delete your browser data, your account will be reset and cannot be recovered.

### 6. Data Retention Period

- Active timetables: Until deleted by user or removed by administrator
- Deleted timetables: Permanently deleted upon admin approval after soft deletion
- Voting records: Stored in local browser cache

### 7. Cookies and Tracking Technologies

Chzzk Timetable (extension and web version):
- **Does not use cookies**
- **Does not track users**
- **Does not display advertisements**

### 8. Third-Party Services

Chzzk Timetable uses the following services:

- **Google Firebase**: Data storage and authentication
  - [Firebase Privacy Policy](https://firebase.google.com/support/privacy)
- **Chzzk API**: Channel information, channel search and replay (VOD) lookup
  - [Naver Privacy Policy](https://policy.naver.com/policy/privacy_en.html)
- **Cloudflare**: Web version hosting and Chzzk API relay
  - [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/)

### 9. Children's Privacy

This service is not directed to children under 14 years of age and does not knowingly collect personal information from children.

### 10. Changes to Privacy Policy

If the privacy policy changes:
- Notification through extension updates
- Separate notice for significant changes

### 11. Contact

For questions about this privacy policy:
- **GitHub Issues**: https://github.com/Wd-70/chzzk-timetable/issues
- **Email**: kjk7052@gmail.com

---

## 적용 범위 (Scope)

이 개인정보 처리방침은 **치지직 시간표** Chrome 확장 프로그램과 웹 버전(https://chzzk-timetable.pages.dev)에 적용됩니다.

This privacy policy applies to the **Chzzk Timetable** Chrome extension and its web version (https://chzzk-timetable.pages.dev).

---

## 동의 (Consent)

확장 프로그램을 설치하거나 웹 버전을 사용함으로써, 귀하는 이 개인정보 처리방침에 동의하는 것으로 간주됩니다.

By installing the extension or using the web version, you consent to this privacy policy.
