"use client";

import { HubConnectionBuilder, HttpTransportType } from "@microsoft/signalr";
import { useEffect, useState } from "react";
import Link from "next/link";

import { Brand, formatToken } from "../suwadora";

type PublicToken = { tokenNumber: number; room: string };
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5080";

export default function OpdDisplay() {
  const [counts, setCounts] = useState<{booked:number;waiting:number;active:number;completed:number} | null>(null);
  const [stamp, setStamp] = useState("");
  const [tokens, setTokens] = useState<PublicToken[] | null>(null);
  const [connection, setConnection] = useState("Connecting…");
  const [snapshotError, setSnapshotError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let revision = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const hub = new HubConnectionBuilder()
      .withUrl(`${apiUrl}/hubs/opd`, { transport: HttpTransportType.WebSockets, skipNegotiation: true, withCredentials: false })
      .withAutomaticReconnect()
      .build();

    function update(items: PublicToken[]) {
      setTokens(items.map(({ tokenNumber, room }) => ({ tokenNumber, room })));
      setSnapshotError(false);
    }

    async function snapshot() {
      const request = ++revision;
      try {
        const response = await fetch(`${apiUrl}/api/opd/display`, { signal, cache: "no-store" });
        if (!response.ok) throw new Error("Display snapshot failed");
        const items: PublicToken[] = await response.json();
        if (!signal.aborted && request === revision) update(items);
      } catch {
        if (!signal.aborted && request === revision) setSnapshotError(true);
      }
    }

    hub.on("DisplayUpdated", (items: PublicToken[]) => {
      if (signal.aborted) return;
      revision++;
      update(items);
    });
    hub.onreconnecting(() => {
      if (!signal.aborted) setConnection("Reconnecting…");
    });
    hub.onreconnected(() => {
      if (signal.aborted) return;
      setConnection("Live");
      void snapshot();
    });
    hub.onclose(() => {
      if (signal.aborted) return;
      setConnection("Reconnecting…");
      retry = setTimeout(() => void connect(), 2_000);
    });

    async function connect() {
      try {
        await hub.start();
        if (signal.aborted) return;
        setConnection("Live");
        await snapshot();
      } catch {
        if (signal.aborted) return;
        setConnection("Reconnecting…");
        retry = setTimeout(() => void connect(), 2_000);
      }
    }

    async function refresh() {
      void snapshot();
      try {
        const r = await fetch(`${apiUrl}/api/opd/display/counts`, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]) });
        if (!r.ok) throw new Error();
        const c = await r.json();
        if (!signal.aborted) {
          setCounts(c);
          setStamp(new Date().toLocaleTimeString("en-GB", {timeZone:"Asia/Colombo"}));
        }
      } catch { if (!signal.aborted) setCounts(null); }
    }
    void refresh();
    const interval = setInterval(refresh, 15000);
    void connect();
    return () => {
      clearInterval(interval);
      controller.abort();
      clearTimeout(retry);
      void hub.stop();
    };
  }, []);

  return (
    <main className="suwa-board">
      <div className="suwa-board-frame">
      <header><Brand /><h1>OPD queue</h1><span role="status">{snapshotError ? "Retrying…" : connection}</span></header>
      <section aria-label="Today’s OPD activity">
        <p>Today · Colombo {counts ? "· Counts updated " + stamp : "· Counts unavailable — retrying"} · Refreshes every 15 seconds</p>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(145px,100%),1fr))",gap:12}}>
          {Object.entries({"Booked":counts?.booked,"Waiting":counts?.waiting,"Called / in room":counts?.active,"Completed":counts?.completed}).map(([label,value]) =>
            <div key={label} style={{background:"#ffffff12",border:"1px solid #ffffff40",borderRadius:18,padding:"1.2rem"}}>
              {label}<strong style={{display:"block",color:"#ffe59d",fontSize:"clamp(2rem,5vw,5rem)"}}>{value ?? "—"}</strong>
            </div>)}
        </div>
        <h2>Now serving</h2>
      </section>
      {snapshotError && <p role="status">The current display could not be loaded.</p>}
      {!snapshotError && tokens?.length === 0 && <div><p>No active calls. Checked-in patients are counted under Waiting. A token and room appear when a doctor calls.</p>
      <details><summary style={{cursor:"pointer"}}>Preview a fictional call</summary><p>Example only · SAMPLE-018 → Room 2 · Not a live token</p></details></div>}
      {!snapshotError && tokens && tokens.length > 0 && (
        <table>
          <thead><tr><th scope="col">Token<span className="suwa-sr-only"> number</span></th><th scope="col">Room</th></tr></thead>
          <tbody>{tokens.map(({ tokenNumber, room }) => (
            <tr key={tokenNumber}><td aria-label={String(tokenNumber)}>{formatToken(tokenNumber)}</td><td>{room}</td></tr>
          ))}</tbody>
        </table>
      )}
      <Link href="/">SuwaDora sign-in</Link>
      </div>
    </main>
  );
}
