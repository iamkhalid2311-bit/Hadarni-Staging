import { SignupForm } from "@/components/auth/signup-form";
import { AuthShell } from "@/components/ui/hadarni-shell";

export default function SignupPage() {
  return (
    <AuthShell>
      <SignupForm />
    </AuthShell>
  );
}
