"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { InstructorShellChrome } from "@/components/admin/instructor-shell-chrome";
import { ROUTES } from "@/lib/routes";

export function InstructorWorkspaceShell({
  name,
  email,
  logoutForm,
  children,
}: {
  name: string;
  email: string;
  logoutForm: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  // /instructor renders InstructorOverviewClient which passes live alert badge counts into InstructorShellChrome.
  if (pathname === ROUTES.instructor) {
    return <>{children}</>;
  }

  return (
    <InstructorShellChrome name={name} email={email} logoutForm={logoutForm}>
      {children}
    </InstructorShellChrome>
  );
}
