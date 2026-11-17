"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useApiData } from "@/lib/hooks";
import { api } from "@/lib/api-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n/provider";

interface ChannelDetail {
  channel: {
    id: string;
    language: string;
    countryTarget: string | null;
    approvalMode: "MANUAL" | "AUTOPILOT";
    monthlySpendLimitUsd: string | null;
  };
}

export default function SettingsPage() {
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const i18n = useI18n();
  const st = i18n.t.settings;
  const { data, loading, reload } = useApiData<ChannelDetail>(`/channels/${params.id}`);
  const [language, setLanguage] = useState("en");
  const [spendLimit, setSpendLimit] = useState("");
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    if (data?.channel) {
      setLanguage(data.channel.language);
      setSpendLimit(data.channel.monthlySpendLimitUsd ?? "");
    }
  }, [data]);

  async function save() {
    setSaving(true);
    try {
      await api.patch(`/channels/${params.id}/settings`, {
        language,
        monthlySpendLimitUsd: spendLimit ? Number(spendLimit) : null,
      });
      toast({ title: st.saved, variant: "success" });
      reload();
    } catch (err) {
      toast({ title: st.saveFailed, description: i18n.errorMessage(err), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function setApprovalMode(mode: "MANUAL" | "AUTOPILOT") {
    setSwitching(true);
    try {
      await api.patch(`/channels/${params.id}/settings`, { approvalMode: mode });
      toast({ title: mode === "AUTOPILOT" ? st.autopilotOn : st.autopilotOff, variant: "success" });
      reload();
    } catch (err) {
      toast({ title: st.saveFailed, description: i18n.errorMessage(err), variant: "destructive" });
    } finally {
      setSwitching(false);
    }
  }

  if (loading || !data) return <Skeleton className="h-96" />;
  const autopilot = data.channel.approvalMode === "AUTOPILOT";

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>{st.general}</CardTitle>
          <CardDescription>{st.generalDesc}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="language">{st.language}</Label>
            <Input id="language" value={language} onChange={(e) => setLanguage(e.target.value)} className="max-w-40" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="spend">{st.spendLimit}</Label>
            <Input id="spend" type="number" min={0} value={spendLimit} onChange={(e) => setSpendLimit(e.target.value)} placeholder={st.noLimit} className="max-w-40" />
          </div>
          <Button onClick={save} loading={saving} className="self-start">
            {st.saveChanges}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {st.approvalMode}
            <Badge variant={autopilot ? "success" : "secondary"}>{autopilot ? st.autopilotLabel : st.manualLabel}</Badge>
          </CardTitle>
          <CardDescription>{autopilot ? st.autopilotDesc : st.manualDesc}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ul className="list-disc ps-5 text-sm text-muted-foreground">
            <li>{st.autopilotPoint1}</li>
            <li>{st.autopilotPoint2}</li>
            <li>{st.autopilotPoint3}</li>
          </ul>
          <Button variant={autopilot ? "outline" : "default"} onClick={() => setApprovalMode(autopilot ? "MANUAL" : "AUTOPILOT")} loading={switching} className="self-start">
            {autopilot ? st.switchToManual : st.switchToAutopilot}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
