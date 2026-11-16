"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { CHECKOUT_MESSAGE_TYPE } from "@/components/plans-dialog";

/**
 * Where PayPlus sends the payer after the payment page (its refURL_success / refURL_failure).
 * Inside the checkout dialog's iframe it hands the outcome to the dialog; opened as a full
 * page (the "open in a new tab" fallback) it lands on the billing page instead.
 */
export default function CheckoutCompletePage() {
  const router = useRouter();

  useEffect(() => {
    const status = new URLSearchParams(window.location.search).get("status") === "success" ? "success" : "cancelled";
    if (window.parent !== window) {
      window.parent.postMessage({ type: CHECKOUT_MESSAGE_TYPE, status }, window.location.origin);
    } else {
      router.replace(`/profile?checkout=${status}`);
    }
  }, [router]);

  return (
    <div className="flex min-h-[300px] items-center justify-center bg-background">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}
