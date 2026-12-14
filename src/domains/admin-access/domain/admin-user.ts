export interface AdminUser {
  id: string;
  email: string;
  googleSub: string | null;
  name: string | null;
  pictureUrl: string | null;
  lastSignInAt: Date | null;
  createdAt: Date;
}
