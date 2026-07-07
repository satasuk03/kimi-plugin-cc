// Pure formatting functions: no fs/process access, just data in -> markdown
// string out. Keeping this pure makes it trivial to unit test.

export function renderSetupReport(report) {
  const lines = [
    "# Kimi Setup",
    "",
    `Status: ${report.ready ? "ready" : "needs attention"}`,
    "",
    "Checks:",
    `- kimi CLI: ${report.available ? `available (${report.version ?? report.kimiDetail})` : `not found (${report.kimiDetail})`}`,
    `- auth: ${report.authenticated ? `authenticated via ${report.authMethod}` : "not authenticated"} (${report.authDetail})`,
    ""
  ];

  if (report.nextSteps.length > 0) {
    lines.push("Next steps:");
    for (const step of report.nextSteps) {
      lines.push(`- ${step}`);
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function renderBackgroundStarted(job) {
  return `Kimi ${job.kind} started in the background as ${job.id}. Check /kimi:status ${job.id}.\n`;
}

// Renders a single kimi execution result verbatim -- this is what task/reason
// forward back through the worker/reasoner agents unmodified.
export function renderTaskResult(execution) {
  if (execution.finalMessage) {
    return execution.finalMessage.endsWith("\n") ? execution.finalMessage : `${execution.finalMessage}\n`;
  }

  const detail = execution.stderrText?.trim();
  const message =
    execution.status === "failed"
      ? `Kimi did not return a final message.${detail ? `\n\n${detail}` : ""}`
      : "Kimi did not return a final message.";
  return `${message}\n`;
}

export function renderResultReport(job) {
  if (job.rendered) {
    return job.rendered.endsWith("\n") ? job.rendered : `${job.rendered}\n`;
  }

  const lines = [`# Kimi Result: ${job.id}`, "", `Status: ${job.status}`];
  if (job.summary) {
    lines.push(`Summary: ${job.summary}`);
  }
  if (job.errorMessage) {
    lines.push("", job.errorMessage);
  } else {
    lines.push("", "No result payload was stored for this job.");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function renderJobStatusReport(job) {
  const lines = ["# Kimi Job Status", "", `Job: ${job.id}`, `Kind: ${job.kind}`, `Status: ${job.status}`];

  if (job.phase) {
    lines.push(`Phase: ${job.phase}`);
  }
  if (job.summary) {
    lines.push(`Summary: ${job.summary}`);
  }
  if (job.errorMessage) {
    lines.push(`Error: ${job.errorMessage}`);
  }
  if (job.progressPreview?.length) {
    lines.push("", "Progress:");
    for (const line of job.progressPreview) {
      lines.push(`- ${line}`);
    }
  }

  if (job.status === "queued" || job.status === "running") {
    lines.push("", `Cancel: /kimi:cancel ${job.id}`);
  } else {
    lines.push("", `Result: /kimi:result ${job.id}`);
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function renderStatusReport(snapshot) {
  const lines = ["# Kimi Status", ""];

  if (snapshot.jobs.length === 0) {
    lines.push("No jobs recorded yet.");
    return `${lines.join("\n").trimEnd()}\n`;
  }

  for (const job of snapshot.jobs) {
    const parts = [job.id, job.kind, job.status];
    if (job.phase) {
      parts.push(job.phase);
    }
    if (job.summary) {
      parts.push(job.summary);
    }
    lines.push(`- ${parts.join(" | ")}`);
    if (job.progressPreview?.length) {
      for (const line of job.progressPreview) {
        lines.push(`    ${line}`);
      }
    }
  }

  if (!snapshot.all) {
    lines.push("", "Pass --all to see the full job history.");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function renderCancelReport(job) {
  return `Cancelled ${job.id} (${job.kind}).\n`;
}

export function renderResumeCandidate(data) {
  if (!data.available) {
    return "No resumable Kimi task found for this session.\n";
  }
  return `Resumable Kimi task available: ${data.jobId}${data.summary ? ` — ${data.summary}` : ""}\n`;
}
