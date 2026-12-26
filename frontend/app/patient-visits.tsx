import type { User } from "firebase/auth";
import { useEffect, useState } from "react";
import { useClinicalResource } from "./clinical-resource";
import { opdDateTime } from "./opd-time";
import { Veranda } from "./suwadora";

type Summary = { visitId: number; opdDate: string; summary: string; publishedAt: string };
type Result = { id: number; test: string; result: string; publishedAt: string };
type Appointment = { id: number; startsAt: string };

export function PatientVisits({ user, apiUrl, screen }: { user: User; apiUrl: string; screen: string }) {
  const summaries = useClinicalResource<Summary[]>(user, apiUrl, "/api/clinical/me/visits");
  const results = useClinicalResource<Result[]>(user, apiUrl, "/api/clinical/me/lab");
  const appointments = useClinicalResource<Appointment[]>(user, apiUrl, "/api/clinical/me/appointments");
  const [testType, setTestType] = useState("");
  const [appointmentPeriod, setAppointmentPeriod] = useState<"upcoming" | "past">("upcoming");
  const now = Date.now();
  const upcoming = appointments.data?.filter((item) => Date.parse(item.startsAt) >= now);
  const past = appointments.data?.filter((item) => Date.parse(item.startsAt) < now);
  const showVisits = screen === "my-visits";
  const showLab = screen === "patient-lab-results";
  const showAppointments = screen === "patient-appointments";
  const { refresh: refreshLab } = results;
  const { refresh: refreshVisits } = summaries;
  const { refresh: refreshSchedule } = appointments;
  useEffect(() => {
    const refresh = showLab ? refreshLab : showVisits ? refreshVisits : showAppointments ? refreshSchedule : null;
    if (!refresh) return;
    const update = () => { if (!document.hidden) refresh(); };
    update();
    const timer = window.setInterval(update, 20000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [showLab, showVisits, showAppointments, refreshLab, refreshVisits, refreshSchedule]);
  const title = showLab ? "Lab Results" : showAppointments ? "Appointments" : "My Visits";
  const visibleAppointments = appointmentPeriod === "upcoming" ? upcoming : past;
  const next = upcoming?.[0];
  const types = [...new Set(results.data?.map((item) => item.test))].sort();

  return (
    <section className="suwa-record-layout" aria-label={title} id="my-visits">
      <aside className="suwa-record-rail">
      <h1>{title}</h1>
      <p>{showLab ? "Your published laboratory results" : showAppointments ? "Your OPD follow-up appointments"
        : "Your OPD visit history and published summaries"}</p>
      <button type="button" disabled={summaries.loading || results.loading || appointments.loading} onClick={() => {
        summaries.refresh();
        results.refresh();
        appointments.refresh();
      }}>Refresh now</button><small>Updates every 20 seconds while open</small>
      {showAppointments && <div className="suwa-filter-buttons" aria-label="Appointment period">
        <button type="button" aria-pressed={appointmentPeriod === "upcoming"} onClick={() => setAppointmentPeriod("upcoming")}>Upcoming</button>
        <button type="button" aria-pressed={appointmentPeriod === "past"} onClick={() => setAppointmentPeriod("past")}>Past appointments</button>
      </div>}
      {showVisits && <a className="suwa-rail-link" href="#today-tokens">OPD token history</a>}
      <Veranda ivory />
      </aside>

      <div className="suwa-record-main">
      <section hidden={!showVisits} aria-labelledby="visit-summaries">
      <h3 id="visit-summaries">Visit summaries</h3>
      {summaries.loading && !summaries.data ? <p role="status">Loading visit summaries…</p> : summaries.error ? <p role="alert">{summaries.error}</p>
        : summaries.data?.length ? (
          <ul className="suwa-records">{summaries.data.map((item) => (
            <li className="suwa-record" key={item.visitId}>
              <header><time dateTime={item.opdDate}>{item.opdDate}</time><span className="suwa-pill">Summary published</span></header>
              <h4>General OPD</h4>
              <p style={{ whiteSpace: "pre-wrap" }}>{item.summary}</p>
            </li>
          ))}</ul>
        ) : <p>No published visit summaries.</p>}
      </section>

      <section hidden={!showLab} aria-labelledby="patient-lab-heading">
      <h3 id="patient-lab-heading">Lab results</h3>
      {showLab && <label className="suwa-inline">Test type <select value={testType} onChange={(event) => setTestType(event.target.value)}>
        <option value="">All test types</option>{types.map((type) => <option key={type}>{type}</option>)}
      </select></label>}
      {results.loading && !results.data ? <p role="status">Loading lab results…</p> : results.error ? <p role="alert">{results.error}</p>
        : results.data?.length ? (
          <ul className="suwa-records">{results.data.filter((item) => !testType || item.test === testType).map((item) => (
            <li className="suwa-record" key={item.id}>
              <details>
                <summary><strong>{item.test}</strong> <span className="suwa-pill">Published</span>
                  <time dateTime={item.publishedAt}>{opdDateTime.format(new Date(item.publishedAt))}</time>
                </summary>
                <p style={{ whiteSpace: "pre-wrap" }}>{item.result}</p>
              </details>
            </li>
          ))}</ul>
        ) : <p>No published lab results.</p>}
      {showLab && <SampleReports />}
      </section>

      <section hidden={!showAppointments} aria-labelledby="patient-appointments-heading">
      {showAppointments && next && appointmentPeriod === "upcoming" && <div className="suwa-next">
        <strong>Next follow-up</strong><time dateTime={next.startsAt}>{opdDateTime.format(new Date(next.startsAt))}</time>
      </div>}
      <h3 id="patient-appointments-heading">{appointmentPeriod === "past" ? "Past appointments" : "Upcoming appointments"}</h3>
      {appointments.loading && !appointments.data ? <p role="status">Loading appointments…</p> : appointments.error ? <p role="alert">{appointments.error}</p>
        : visibleAppointments?.length ? (
          <ul className="suwa-records">{visibleAppointments.map((item) => (
            <li className="suwa-record" key={item.id}><header>
              <time dateTime={item.startsAt}>{opdDateTime.format(new Date(item.startsAt))}</time>
              <span className="suwa-pill">{appointmentPeriod === "upcoming" ? "Confirmed" : "Past"}</span>
            </header><p>General OPD</p></li>
          ))}</ul>
        ) : <p>{appointmentPeriod === "past" ? "No past appointments." : "No upcoming appointments."}</p>}
      </section>
      </div>
    </section>
  );
}

const panels = [
  { id: "SYN-041", caseId: "A17 · 34 years", date: "18 Dec 2026", name: "Full blood count", specimen: "EDTA whole blood", collected: "08:10", issued: "09:25",
    rows: [["Haemoglobin", "13.6", "g/dL", "12.0–16.0"], ["White cells", "7.2", "×10⁹/L", "4.0–11.0"], ["Platelets", "254", "×10⁹/L", "150–400"], ["Haematocrit", "41", "%", "36–46"]] },
  { id: "SYN-036", caseId: "B09 · 52 years", date: "16 Dec 2026", name: "Lipid profile", specimen: "Serum", collected: "07:45", issued: "11:20",
    rows: [["Total cholesterol", "182", "mg/dL", "<200"], ["HDL cholesterol", "54", "mg/dL", ">40"], ["LDL cholesterol", "104", "mg/dL", "<100"], ["Triglycerides", "120", "mg/dL", "<150"]] },
  { id: "SYN-028", caseId: "A17 · 34 years", date: "12 Dec 2026", name: "Serum electrolytes", specimen: "Serum", collected: "09:15", issued: "10:50",
    rows: [["Sodium", "139", "mmol/L", "135–145"], ["Potassium", "4.2", "mmol/L", "3.5–5.1"], ["Chloride", "103", "mmol/L", "98–107"]] }
];

function SampleReports() {
  return (
    <details className="suwa-record" style={{ marginTop: "2rem", borderTop: "4px solid var(--maroon)" }}>
      <summary><strong>Sample reports</strong> · 3 fictional examples</summary>
      <p>These examples are separate from your health record. All values and ranges are illustrative. Do not use them for medical decisions.</p>
      {panels.map(panel => (
        <details key={panel.id} style={{ borderTop: "1px solid var(--border)", paddingBlock: "1rem" }}>
          <summary><strong>{panel.name}</strong> · {panel.date}</summary>
          <p><strong>Synthetic case {panel.caseId}</strong> · General OPD · {panel.id}</p>
          <p>{panel.specimen} · Collected {panel.collected} · Reported {panel.issued} (Sri Lanka time)</p>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", textAlign: "left", fontVariantNumeric: "tabular-nums", borderSpacing: "0 .5rem" }}>
              <caption style={{ color: "var(--maroon)", textAlign: "left", fontWeight: 700 }}>Fictional {panel.name.toLowerCase()} · Educational use only</caption>
              <thead style={{ background: "var(--wash)" }}><tr><th scope="col">Test</th><th scope="col">Value</th><th scope="col">Unit</th><th scope="col">Example range</th></tr></thead>
              <tbody>{panel.rows.map(([test, value, unit, range]) => (
                <tr key={test}><th scope="row">{test}</th><td>{value}</td><td>{unit}</td><td>{range}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      ))}
    </details>
  );
}
