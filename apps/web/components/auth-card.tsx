"use client";

import Link from "next/link";
import { Sparkles } from "lucide-react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** The centered card the sign-in style pages share (forgot / reset password). */
export function AuthCard({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center bg-gradient-hero px-4">
      <LanguageSwitcher className="absolute end-4 top-4" />
      <Card className="w-full max-w-sm animate-fade-in">
        <CardHeader className="items-center text-center">
          <Link href="/" className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground" aria-label="ChannelBase">
            <Sparkles className="h-5 w-5" />
          </Link>
          <CardTitle className="text-xl">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">{children}</CardContent>
      </Card>
    </div>
  );
}
