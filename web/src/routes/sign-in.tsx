import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { googleSignInUrl, SIGN_IN_ERRORS } from "@/lib/auth";

export function SignInPage({ error, returnTo }: { error?: string; returnTo: string }) {
  const message = error ? (SIGN_IN_ERRORS[error] ?? "Sign-in failed. Please try again.") : null;
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <Card className="w-full max-w-sm">
        <CardContent className="space-y-5 py-8 text-center">
          <div>
            <p className="text-2xl font-bold text-brand-600">Lead Engine</p>
            <p className="mt-1 text-sm text-slate-500">Admins only. Sign in with your Google account.</p>
          </div>
          {message ? (
            <div role="alert" className="flex gap-2 rounded-md bg-red-50 p-3 text-left text-sm text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{message}</span>
            </div>
          ) : null}
          <Button asChild size="lg" className="w-full">
            <a href={googleSignInUrl(returnTo)}>Sign in with Google</a>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
