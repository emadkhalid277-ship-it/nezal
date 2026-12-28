export type UserReportType = 'question' | 'bug' | 'suggestion';

export type UserReportStatus = 'open' | 'in_review' | 'resolved' | 'dismissed';

export interface UserReport {
  id: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  type: UserReportType;
  details: string;
  pageContext?: string;
  status: UserReportStatus;
  adminNote?: string;
  createdAt: number;
  updatedAt: number;
  resolvedAt?: number | null;
  resolvedBy?: string | null;
}

export const REPORT_DETAILS_MIN_LEN = 5;
export const REPORT_DETAILS_MAX_LEN = 2000;
export const REPORT_ADMIN_NOTE_MAX_LEN = 1000;
