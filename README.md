# 아카라이브 갤러리

Android 앱에서 아카라이브 채널을 열고 게시글 제목을 누르면 사진과 영상만 본문 순서대로 표시됩니다. 좌우로 밀어 한 장씩 넘기고, 마지막 장에서 멈춥니다. 하단의 목록 버튼이나 Android 뒤로 가기를 누르면 목록으로 돌아갑니다.

본문용 이미지가 있는 글은 아카라이브에서 바로 표시합니다. 목록에서 로그인 없이 읽을 수 있는 글의 첫 사진 4장 중 아카라이브 CDN 원본만 확인된 정지 사진은 wsrv.nl에 이미지 URL을 보내 가로 480픽셀 WebP로 미리 변환합니다. 변환이 실패하면 원본으로 표시합니다.

## 설치

로그인한 GitHub 계정으로 이 저장소의 Releases에서 APK를 내려받아 설치하세요. Android 8 이상과 최신 Android System WebView, 인터넷 연결이 필요합니다. 처음 설치할 때는 다운로드에 사용한 앱의 ‘이 출처 허용’을 켜야 할 수 있습니다.

## 빌드

JDK 17 이상, Python 3.9 이상, Android SDK Platform 36과 Build Tools 36.1.0을 사용합니다. `JAVA_HOME`과 `ANDROID_HOME`을 설정하고, 환경 변수 `ARCA_KS_PASS`에 서명 키 저장소 비밀번호를 넣습니다. 키 별칭의 비밀번호도 같은 값이어야 합니다.

```sh
python build.py --keystore /path/to/release.p12 --alias gallery
```

결과는 `build/arca-gallery-1.4.0.apk`에 생성됩니다. 업데이트는 같은 키로 서명해야 합니다. 서명 키와 비밀번호는 저장소에 포함하지 않습니다.
