# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Admin Email Verification | `server/cloudinarySignCore.ts` | 196 | `checkIsAdminUser` trusted the bootstrapped admin email before checking `user.emailVerified`, allowing an unverified account token with a matching email claim to pass server-side admin verification. | High | Fixed | Moved the `if (!user.emailVerified) return false;` check above the bootstrapped admin email check to match `firestore.rules`. |
| User Role Escalation | `firestore.rules` | 377 | `users/{userId}` allowed any signed-in user to create or overwrite their own document without validating `role` or allowed fields, permitting self-assignment of `role: 'admin'`. | High | Fixed | Enforced `role == 'user'` for non-admin creates/updates, locked `uid` and `createdAt` immutability, and restricted modified keys on update. |
| Unauthenticated Session Listing | `firestore.rules` | 773 | `gameSessions/{sessionId}` allowed unauthenticated `get` and `list` access for non-`host_vs_guest` documents (`session-*` local history and `soc_*` social fallback records). | Medium | Fixed | Required authentication (`isSignedIn()`) and ownership/social-participant predicates for `gameSessions` `get`, `list`, and `update` while keeping guest-local `session-*` creation strictly bounded. |
| Ownership Reassignment | `firestore.rules` | 948 | `userCustomQuestions/{questionId}` and `userGameMatches/{matchId}` `update` rules checked `existing().userId == request.auth.uid` without locking `incoming().userId == existing().userId`. | Medium | Fixed | Added `incoming().userId == existing().userId` immutability checks on updates (unless `isAdmin()`). |
| Public Catalog Unauthenticated Question Query | `server/publicCatalogService.ts` & `firestore.rules` | 157 / 923 | `questions` allows public `list` so unauthenticated `publicCatalogService` REST queries can load approved/pending catalog items without Admin/service credentials. | Low (Design Trade-off) | Needs Follow-Up | Documented as an intentional trade-off for Starter/unauthenticated REST; if rejected/pending questions must be hidden from `list`, configure a server credential or query only `status == 'approved'`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firebase Token Verification | `server/cloudinarySignCore.ts` | Server endpoints verify RS256 Firebase ID tokens against Google public X.509 certs (`iss`, `aud`, `exp`, `sub`) on every authenticated call. |
| Anti-Cheat Secret Isolation | `server/onlineDuelEngine.ts` | `select-question` stores `correctAnswer: ''` in Firestore and omits `explanation`; answers are checked server-side in `submit-answer` via `secretAnswerCache` or authoritative Firestore lookup. |
| Online Room Rule Hardening | `firestore.rules` | `/gameRooms/{roomId}` enforces strict per-branch state transitions (`create`, `spectators`, `guest join/reconnect`, `categories`, `start`, `6a-6e` gameplay, `restart`, `claim-host`) and prevents post-finish heartbeats or host swaps. |
| Cloudinary Upload Signing | `server/cloudinarySignCore.ts` & `api/cloudinary/sign.ts` | `CLOUDINARY_API_SECRET` stays strictly server-side (`process.env`), requires verified Admin auth, and enforces a 25 uploads/min per-UID rate limit. |
| Wala Kalima QR & File Paths | `server/walaKalimaEngine.ts` | Uses `crypto.timingSafeEqual`, burns `qrSecret` immediately upon mobile claim, strips secret words from host status/SSE responses, and does not accept raw user filesystem paths. |

---

## PoC Verification

### Unverified Bootstrapped Admin Token Bypass

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Email Verification Check |
| Impact | High |
| Affected File | `server/cloudinarySignCore.ts:192` |
| Test Scenario | RS256-signed Firebase ID token with `email: "emadkhalid277@gmail.com"` and `email_verified: false` passed to `checkIsAdminUser(user, token)`. |

#### How It Was Fixed
Moved `if (!user.emailVerified) { return false; }` to execute first inside `checkIsAdminUser`, before comparing against `BOOTSTRAPPED_ADMIN_EMAIL`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Verified JWT payload enters `checkIsAdminUser` in `server/cloudinarySignCore.ts:192` | `user.emailVerified` is `false` |
| 2 | Guard executes at `server/cloudinarySignCore.ts:196` (`if (!user.emailVerified) return false;`) | Returns `false` immediately before email comparison |
| 3 | Test assertion in `scripts/testPhase6ProductionReadiness.ts` checks return value | **Handled Safely (`false`)** |

#### Conclusion
**Fix Verified** - An unverified account matching the bootstrapped admin email can no longer gain server-side admin privileges.

---

### Self-Escalation via `users/{userId}` and Unauthenticated `gameSessions` Listing

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Field Authorization & Public List Exposure |
| Impact | High / Medium |
| Affected File | `firestore.rules:377`, `firestore.rules:773` |
| Test Scenario | Signed-in user creating `users/{uid}` with `role: "admin"`, or unauthenticated client querying `gameSessions` for local history / `soc_*` docs. |

#### How It Was Fixed
Added explicit field allowlists and `incoming().role == 'user' || isAdmin()` enforcement on `users/{userId}`, locked `userId` immutability on `userCustomQuestions` and `userGameMatches`, required authentication + ownership/social-participant predicates on `gameSessions` reads/lists/updates, linted `firestore.rules` with zero errors, and deployed the rules via `DeployRules`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Non-admin create/update hits `match /users/{userId}` at `firestore.rules:377` with `role: "admin"` | `incoming().role == 'user' \|\| isAdmin()` evaluates to `false` |
| 2 | Unauthenticated list hits `match /gameSessions/{sessionId}` at `firestore.rules:783` | `isAdmin() \|\| (isSignedIn() && ...)` evaluates to `false` |
| 3 | `npx eslint firestore.rules` and `DeployRules` RPC execute cleanly | **Handled Safely (Rules Live on `nezal-4ea44`)** |

#### Conclusion
**Fix Verified** - Regular users cannot self-promote to admin in Firestore, and unauthenticated clients cannot list player session or social fallback records.
