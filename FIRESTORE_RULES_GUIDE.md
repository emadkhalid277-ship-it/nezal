# دليل وقواعد أمان Firestore لمنصة نِزال (NIZAL)
**مشروع Firebase الخاص بك:** `nezal-4ea44`

لقد تم ربط موقعك بمشروع Firebase الخاص بك بنجاح (`nezal-4ea44`).
لتفعيل حفظ وتزامن البيانات وقواعد الأمان وحماية الموقع، انسخ القواعد أدناه وضعها في لوحة تحكم Firebase الخاصة بك.

---

## الخطوة 1: تحديث قواعد أمان Firestore (Rules)

1. افتح صفحة القواعد في مشروعك مباشرة من الرابط التالي:
   👉 **[قواعد Firestore في منصة Firebase](https://console.firebase.google.com/project/nezal-4ea44/firestore/rules)**
2. امسح أي قواعد قديمة موجودة في المربع.
3. انسخ الكود الكامل التالي وضعه في المربع:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // 1. حماية شاملة كافتراضية
    match /{document=**} {
      allow read, write: if false;
    }

    // دوال التحقق المساعدة
    function isValidId(id) {
      return id is string && id.size() >= 1 && id.size() <= 128 && id.matches('^[a-zA-Z0-9_\\-]+$');
    }

    function incoming() {
      return request.resource.data;
    }

    function existing() {
      return resource.data;
    }

    function isSignedIn() {
      return request.auth != null;
    }

    function isVerifiedUser() {
      return isSignedIn() && (request.auth.token.email_verified == true || request.auth.token.firebase.sign_in_provider == 'google.com');
    }

    // المشرف: إما بريدك الإلكتروني المعتمد (مع تجاهل حالة الأحرف) أو مسجل في جدول admins
    function isAdmin() {
      return isVerifiedUser() && (
        ('email' in request.auth.token &&
          request.auth.token.email is string &&
          request.auth.token.email.lower() == 'emadkhalid277@gmail.com') ||
        exists(/databases/$(database)/documents/admins/$(request.auth.uid))
      );
    }

    // 2. جدول المشرفين (admins)
    match /admins/{adminId} {
      allow get: if isSignedIn() && isValidId(adminId) && request.auth.uid == adminId;
      allow list: if false;
      allow create, update, delete: if false;
    }

    // 3. جدول المستخدمين وتسجيل الدخول (users)
    match /users/{userId} {
      allow get: if isSignedIn() && (request.auth.uid == userId || isAdmin());
      allow list: if isAdmin();
      allow create, update: if isSignedIn() && request.auth.uid == userId;
      allow delete: if isAdmin();
    }

    // 4. جدول جلسات وسجلات اللعب (gameSessions)
    // ملاحظة: النسخة الكاملة والصارمة للتحقق من الحقول موجودة داخل ملف firestore.rules في المشروع
    match /gameSessions/{sessionId} {
      allow get, list: if isAdmin() || isSignedIn();
      allow create, update: if isSignedIn() || isAdmin();
      allow delete: if isAdmin() || (isSignedIn() && resource.data.userId == request.auth.uid);
    }

    // 5. الفئات الرئيسية (mainCategories)
    match /mainCategories/{mainCategoryId} {
      allow get, list: if true;
      allow create, update, delete: if isAdmin();
    }

    // 6. الفئات الفرعية (subcategories)
    match /subcategories/{subcategoryId} {
      allow get, list: if true;
      allow create, update, delete: if isAdmin();
    }

    // 7. بنك الأسئلة (questions)
    match /questions/{questionId} {
      allow get, list: if true;
      allow create: if isAdmin() || (incoming().authorId == 'system' && incoming().status == 'pending');
      allow update, delete: if isAdmin();
    }

    // 8. إعدادات المنصة والتواصل والمكافآت والمساعدات التكتيكية (settings: contact, point_steal, question_dedup, visual_effects, rewards, leaderboard, lifelines)
    // يدعم settings/rewards حقول customItems و customChallenges (حتى 40 عنصراً لكل منهما)
    // يدعم settings/lifelines حقول enabled و maxPerQuestion (1–5) و items (حتى 20 مساعدة)
    match /settings/{settingId} {
      allow get, list: if true;
      allow create, update: if isAdmin();
      allow delete: if false;
    }

    // 9. بلاغات اللاعبين والمشاكل (userReports)
    // يجب وضع isAdmin() أولاً لضمان وصول لوحة المشرف لجميع البلاغات
    match /userReports/{reportId} {
      allow get, list: if isAdmin() || (isSignedIn() && resource.data.userId == request.auth.uid);
      allow create: if isSignedIn() && incoming().userId == request.auth.uid && incoming().status == 'open';
      allow update, delete: if isAdmin();
    }

    // 10. غرف اللعب عن بُعد (gameRooms) وملخص الغرف العامة (publicRooms)
    match /gameRooms/{roomId} {
      allow get, list: if isSignedIn();
      allow create, update: if isSignedIn() || isAdmin();
      allow delete: if isAdmin();
    }
    match /publicRooms/{roomCode} {
      allow get, list: if isSignedIn();
      allow create, update, delete: if isSignedIn() || isAdmin();
    }

    // 11. سجل المباريات والتقدم (userGameMatches)
    match /userGameMatches/{matchId} {
      allow get, list: if isAdmin() || (isSignedIn() && resource.data.userId == request.auth.uid);
      allow create: if isSignedIn() && incoming().userId == request.auth.uid;
      allow update, delete: if isAdmin() || (isSignedIn() && existing().userId == request.auth.uid);
    }

    // 12. الملفات الشخصية ولوحة المتصدرين والمكافآت المثبتة والتحديات اليومية
    // إعدادات لوحة المتصدرين (إضافة/إخفاء/حظر أسماء ودمج الأسماء المكررة): /settings/leaderboard
    // يدعم hideFromLeaderboard لإخفاء حسابات المشرفين أو الحسابات الآلية من لوحة المتصدرين
    // يدعم rewards: xp, level, rewardPoints, claimedAchievementIds, unlockedRewardIds,
    // equippedTitleId, equippedFrameId, pinnedBadgeIds (حتى 3), dailyChallengeKey, claimedDailyIds (حتى 10), updatedAt
    match /playerProfiles/{userId} {
      allow get, list: if isSignedIn();
      allow create: if isSignedIn() && request.auth.uid == userId;
      allow update: if (isSignedIn() && request.auth.uid == userId) ||
        (isAdmin() && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['rewards', 'hideFromLeaderboard', 'updatedAt']));
      allow delete: if isAdmin();
    }

    // 13. نظام الأصدقاء والحظر والدعوات والإشعارات
    match /userBlocks/{blockId} {
      allow get: if isSignedIn() && (blockId.matches('^' + request.auth.uid + '_.*') || blockId.matches('.*_' + request.auth.uid + '$'));
      allow list: if isSignedIn() && resource.data.blockerUid == request.auth.uid;
      allow create: if isSignedIn() && incoming().blockerUid == request.auth.uid;
      allow delete: if isSignedIn() && existing().blockerUid == request.auth.uid;
    }
    match /friendRequests/{requestId} {
      allow get, list: if isSignedIn() && (resource.data.fromUid == request.auth.uid || resource.data.toUid == request.auth.uid);
      allow create: if isSignedIn() && incoming().fromUid == request.auth.uid;
      allow update, delete: if isSignedIn() && (existing().fromUid == request.auth.uid || existing().toUid == request.auth.uid);
    }
    match /friendships/{pairId} {
      allow get, list: if isSignedIn() && (resource.data.user1 == request.auth.uid || resource.data.user2 == request.auth.uid);
      allow create: if isSignedIn() && (incoming().user1 == request.auth.uid || incoming().user2 == request.auth.uid);
      allow delete: if isSignedIn() && (existing().user1 == request.auth.uid || existing().user2 == request.auth.uid);
    }
    match /gameInvites/{inviteId} {
      allow get, list: if isSignedIn() && (resource.data.fromUid == request.auth.uid || resource.data.toUid == request.auth.uid);
      allow create: if isSignedIn() && incoming().fromUid == request.auth.uid;
      allow update, delete: if isSignedIn() && (existing().fromUid == request.auth.uid || existing().toUid == request.auth.uid);
    }
    match /notifications/{notifId} {
      allow get, list: if isSignedIn() && resource.data.userId == request.auth.uid;
      allow create: if isSignedIn() && incoming().actorUid == request.auth.uid;
      allow update, delete: if isSignedIn() && existing().userId == request.auth.uid;
    }

    // 14. سجل الأسئلة التي شاهدها اللاعب لمنع التكرار (userSeenQuestions)
    match /userSeenQuestions/{recordId} {
      allow get, list: if isAdmin() || (isSignedIn() && resource.data.userId == request.auth.uid);
      allow create, update: if isSignedIn() && incoming().userId == request.auth.uid;
      allow delete: if isAdmin();
    }
  }
}
```

> **مهم:** الملف المرجعي الكامل والصارم مع جميع دوال التحقق من الحقول هو `/firestore.rules`، وهو الذي يُنشر مباشرة إلى Firebase عبر أداة النشر.

---

## الخطوة 2: تفعيل تسجيل الدخول (Authentication)

1. افتح صفحة تسجيل الدخول في مشروعك:
   👉 **[Authentication في منصة Firebase](https://console.firebase.google.com/project/nezal-4ea44/authentication/providers)**
2. اضغط على **«Get Started» (البدء)** إذا لم تكن مفعلة.
3. فعّل طرق تسجيل الدخول التالية:
   - **Google**: فعّلها واختر إيميل الدعم (`emadkhalid277@gmail.com`) ثم حفظ.
   - **Email/Password (البريد الإلكتروني/كلمة المرور)**: فعّلها ثم اضغط حفظ.
4. في قسم **Settings -> Authorized Domains** (النطاقات المصرح بها):
   تأكد من إضافة النطاق الخاص بتطبيقك أو نطاق موقعك حتى يعمل تسجيل دخول Google بسلاسة.

---

## الخطوة 3: تفعيل قاعدة بيانات Firestore

إذا لم تكن أنشأت Firestore Database بعد:
1. اذهب إلى: **[Firestore Database](https://console.firebase.google.com/project/nezal-4ea44/firestore)**
2. اضغط **Create Database**، واختر المنطقة الأقرب لك (مثل `eur3 (europe-west)` أو `asia-south1`).
3. اختر وضع **Production Mode**، ثم اضغط **Create**.
4. طبق الخطوة 1 لنشر القواعد.

---

## البيانات المحفوظة في الفايرستور تلقائياً:

- **الأسئلة والفئات**: تُخزّن في `/questions` و `/subcategories` و `/mainCategories`.
- **ملفات اللاعبين ولوحة المتصدرين والمكافآت**: تُحفظ في `/playerProfiles/{userId}` شاملاً الإحصائيات، الإطارات والألقاب المفعّلة، العناصر المثبتة (حتى 3)، وحالة التحديات اليومية.
- **إعدادات المنصة والتواصل والمكافآت**: تُخزّن في `/settings/contact` و `/settings/rewards` (مع الإطارات والجوائز والتحديات المخصصة).
- **البلاغات والمشاكل**: تصل مباشرة إلى لوحة المشرف من `/userReports`.
- **المباريات والغرف العامة**: نتائج المباريات في `/userGameMatches` و `/gameSessions` والغرف المتاحة في `/publicRooms`.
