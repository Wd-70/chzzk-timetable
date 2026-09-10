// 이미지 업로드(FlareBridge) 설정 파일 템플릿
// 이 파일을 복사하여 image-host-config.js로 이름을 변경하고
// FlareBridge에서 발급한 실제 키로 교체하세요.
//
// 키 발급 (FlareBridge 저장소에서):
//   node scripts/generate-api-key.mjs chzzk-timetable chzzk-timetable w
// 발급된 항목을 FlareBridge의 API_KEYS 환경변수에 추가한 뒤,
// 아래에는 마지막 필드(키 문자열)만 넣습니다.

// 기본 업로드 API 키.
// 설정 페이지에서 키를 직접 입력하면 그 값이 이 기본값보다 우선한다.
const IMAGE_HOST_DEFAULT_API_KEY = "YOUR_FLAREBRIDGE_API_KEY";
