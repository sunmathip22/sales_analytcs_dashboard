(() => {
  "use strict";

  const STORAGE_KEYS = {
    theme: "sales_dashboard_theme",
    currency: "sales_dashboard_currency",
    numberFormat: "sales_dashboard_numfmt",
    trendType: "sales_dashboard_trendtype",
  };

  const COLUMN_ALIASES = {
    order_id: ["order_id", "invoice_no", "invoice_id", "transaction_id", "order_number"],
    order_date: ["order_date", "date", "invoice_date", "sales_date", "transaction_date", "ship_date"],
    revenue: ["revenue", "sales", "total_sales", "amount", "total_amount", "net_sales", "gross_sales"],
    quantity: ["quantity", "qty", "units", "units_sold", "order_quantity"],
    unit_price: ["unit_price", "price", "price_each", "selling_price"],
    profit: ["profit", "net_profit", "gross_profit", "margin"],
    discount: ["discount", "discount_pct", "discount_rate"],
    product: ["product_name", "product", "item", "item_name", "sku", "product_id"],
    category: ["category", "product_category", "sub_category", "department"],
    region: ["region", "area", "territory", "market"],
    state: ["state", "province", "city", "country"],
    segment: ["segment", "customer_segment", "customer_type", "channel"],
  };

  // Cohesive palette built around one primary blue accent and clean supporting tones
  const PALETTE = [
    "#2563eb", "#0ea5e9", "#14b8a6", "#6366f1", "#f59e0b",
    "#8b5cf6", "#06b6d4", "#64748b", "#3b82f6", "#10b981",
  ];

  const state = {
    rows: [],
    filteredRows: [],
    colMap: {},
    detectedColumns: [],
    charts: {},
    sourceLabel: "None",
    activeSection: "overview",
    themeChoice: "light",
    resolvedTheme: "light",
    prefs: {
      currency: "$",
      numberFormat: "full",
      trendType: "line",
    },
  };

  function readStorage(key, fallback) {
    try {
      const val = window.localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (_err) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (_err) {
      // Ignore storage access restrictions
    }
  }

  const toSnakeCase = (str) =>
    String(str || "")
      .replace(/^\uFEFF/, "")
      .trim()
      .replace(/[^0-9a-zA-Z]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase();

  const MONTH_NAMES = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  function formatYearMonthLabel(ym) {
    const match = String(ym || "").match(/^(\d{4})-(\d{2})$/);
    if (!match) return String(ym || "");
    const monthIdx = Number(match[2]) - 1;
    const monthName = MONTH_NAMES[monthIdx] || match[2];
    return `${monthName} ${match[1]}`;
  }

  function formatMoney(val, isAxis = false) {
    if (val === null || val === undefined || Number.isNaN(val)) return "N/A";
    const num = Number(val);
    const sym = state.prefs.currency;
    const sign = num < 0 ? "-" : "";
    const abs = Math.abs(num);

    if (state.prefs.numberFormat === "compact") {
      if (abs >= 1e9) return `${sign}${sym}${(abs / 1e9).toFixed(2)}B`;
      if (abs >= 1e6) return `${sign}${sym}${(abs / 1e6).toFixed(2)}M`;
      if (abs >= 1e3) return `${sign}${sym}${(abs / 1e3).toFixed(1)}K`;
      return `${sign}${sym}${abs.toLocaleString("en-US", { maximumFractionDigits: isAxis ? 0 : 2 })}`;
    }

    return (
      sign +
      sym +
      abs.toLocaleString("en-US", {
        minimumFractionDigits: isAxis ? 0 : 2,
        maximumFractionDigits: isAxis ? 0 : 2,
      })
    );
  }

  function formatCount(val) {
    const num = Number(val || 0);
    if (state.prefs.numberFormat === "compact") {
      if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
      if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
    }
    return num.toLocaleString("en-US");
  }

  function resolveSystemTheme() {
    try {
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
    } catch (_err) {
      // Fallback to light
    }
    return "light";
  }

  function applyTheme(choice) {
    const valid = choice === "dark" || choice === "system" ? choice : "light";
    state.themeChoice = valid;
    state.resolvedTheme = valid === "system" ? resolveSystemTheme() : valid;

    document.documentElement.setAttribute("data-theme", state.resolvedTheme);
    writeStorage(STORAGE_KEYS.theme, valid);

    ["light", "dark", "system"].forEach((opt) => {
      const btn = document.getElementById(`theme-opt-${opt}`);
      if (btn) btn.classList.toggle("active", opt === valid);
    });

    const labelEl = document.getElementById("theme-active-label");
    if (labelEl) {
      labelEl.textContent = valid === "system" ? `System (${state.resolvedTheme})` : valid[0].toUpperCase() + valid.slice(1);
    }

    renderActiveSectionCharts();
  }

  function getChartThemeColors() {
    const isDark = state.resolvedTheme === "dark";
    return {
      text: isDark ? "#cbd5e1" : "#475569",
      grid: isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(15, 23, 42, 0.08)",
      tooltipBg: isDark ? "#0f172a" : "#ffffff",
      tooltipText: isDark ? "#f8fafc" : "#0f172a",
      tooltipBorder: isDark ? "#334155" : "#cbd5e1",
      pieBorder: isDark ? "#111827" : "#ffffff",
    };
  }

  function decodeFileBuffer(buffer) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch (_utf8Err) {
      try {
        return new TextDecoder("windows-1252").decode(buffer);
      } catch (_winErr) {
        return new TextDecoder("iso-8859-1").decode(buffer);
      }
    }
  }

  function parseCSV(rawText) {
    const text = String(rawText || "").replace(/^\uFEFF/, "");
    const table = [];
    let row = [];
    let cell = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (ch === '"' && inQuotes && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        row.push(cell.trim());
        cell = "";
      } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
        if (ch === "\r" && next === "\n") i++;
        row.push(cell.trim());
        if (row.some((v) => v !== "")) table.push(row);
        row = [];
        cell = "";
      } else {
        cell += ch;
      }
    }
    if (cell.length > 0 || row.length > 0) {
      row.push(cell.trim());
      if (row.some((v) => v !== "")) table.push(row);
    }

    if (table.length < 2) return [];
    const headers = table[0].map(toSnakeCase);
    return table.slice(1).map((r) => {
      const obj = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = r[idx] !== undefined ? r[idx] : "";
      });
      return obj;
    });
  }

  function parseFlexibleDate(val) {
    if (!val) return null;
    const str = String(val).trim();
    const slashMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
    if (slashMatch) {
      let a = Number(slashMatch[1]);
      let b = Number(slashMatch[2]);
      let y = Number(slashMatch[3]);
      if (y < 100) y += y >= 70 ? 1900 : 2000;
      let m = a;
      let d = b;
      if (a > 12 && b <= 12) {
        d = a;
        m = b;
      }
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return { year: String(y), month: String(m) };
      }
    }

    const isoMatch = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    if (isoMatch) {
      return { year: isoMatch[1], month: String(Number(isoMatch[2])) };
    }

    const dt = new Date(str);
    if (!Number.isNaN(dt.getTime())) {
      return { year: String(dt.getFullYear()), month: String(dt.getMonth() + 1) };
    }
    return null;
  }

  function detectColumns(sampleRow) {
    const keys = new Set(Object.keys(sampleRow || {}));
    const map = {};
    for (const [role, candidates] of Object.entries(COLUMN_ALIASES)) {
      map[role] = candidates.find((c) => keys.has(c)) || null;
    }
    return map;
  }

  function toNumber(val) {
    if (val === null || val === undefined || val === "") return NaN;
    const cleaned = String(val).replace(/[$,₹€\s]/g, "").replace(/,/g, "");
    return Number(cleaned);
  }

  function normalizeRecords(records) {
    if (!records || !records.length) return [];
    const normalizedKeysRecords = records.map((rec) => {
      const out = {};
      for (const [k, v] of Object.entries(rec)) {
        const sk = toSnakeCase(k);
        if (sk) out[sk] = v;
      }
      return out;
    });

    state.detectedColumns = Object.keys(normalizedKeysRecords[0]);
    state.colMap = detectColumns(normalizedKeysRecords[0]);
    const colMap = state.colMap;

    return normalizedKeysRecords
      .map((r) => {
        const item = { ...r };
        let rev = colMap.revenue ? toNumber(r[colMap.revenue]) : NaN;
        if (Number.isNaN(rev) && colMap.quantity && colMap.unit_price) {
          const q = toNumber(r[colMap.quantity]);
          const p = toNumber(r[colMap.unit_price]);
          if (!Number.isNaN(q) && !Number.isNaN(p)) rev = q * p;
        }
        item._revenue = Number.isNaN(rev) ? null : rev;

        const prof = colMap.profit ? toNumber(r[colMap.profit]) : NaN;
        item._profit = Number.isNaN(prof) ? null : prof;

        const disc = colMap.discount ? toNumber(r[colMap.discount]) : NaN;
        item._discount = Number.isNaN(disc) ? null : disc;

        let yearVal = r.year !== undefined && r.year !== null ? String(r.year).trim() : "";
        let monthVal = r.month !== undefined && r.month !== null ? String(r.month).trim() : "";
        if (colMap.order_date && r[colMap.order_date] && (!yearVal || !monthVal)) {
          const parsed = parseFlexibleDate(r[colMap.order_date]);
          if (parsed) {
            if (!yearVal) yearVal = parsed.year;
            if (!monthVal) monthVal = parsed.month;
          }
        }
        item._year = yearVal || null;
        item._yearMonth = yearVal && monthVal ? `${yearVal}-${String(monthVal).padStart(2, "0")}` : null;
        return item;
      })
      .filter((r) => r._revenue !== null);
  }

  function populateFilters(rows) {
    const geoCol = state.colMap.region || state.colMap.state;
    const fill = (id, values, defaultLabel) => {
      const sel = document.getElementById(id);
      if (!sel) return;
      sel.innerHTML = `<option value="ALL">${defaultLabel}</option>`;
      const unique = [
        ...new Set(values.filter((v) => v !== null && v !== undefined && String(v).trim() !== "")),
      ].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));

      unique.forEach((v) => {
        const opt = document.createElement("option");
        opt.value = String(v);
        opt.textContent = String(v);
        sel.appendChild(opt);
      });
      sel.disabled = unique.length === 0;
    };

    fill("filter-year", rows.map((r) => r._year), "All Years");
    fill("filter-category", state.colMap.category ? rows.map((r) => r[state.colMap.category]) : [], "All Categories");
    fill("filter-region", geoCol ? rows.map((r) => r[geoCol]) : [], "All Regions");
  }

  function getFilteredRows() {
    const yearVal = document.getElementById("filter-year").value;
    const catVal = document.getElementById("filter-category").value;
    const regVal = document.getElementById("filter-region").value;
    const geoCol = state.colMap.region || state.colMap.state;

    return state.rows.filter((r) => {
      if (yearVal !== "ALL" && r._year !== yearVal) return false;
      if (catVal !== "ALL" && state.colMap.category && String(r[state.colMap.category]) !== catVal) return false;
      if (regVal !== "ALL" && geoCol && String(r[geoCol]) !== regVal) return false;
      return true;
    });
  }

  function countOrders(rows) {
    if (state.colMap.order_id) {
      return new Set(rows.map((r) => r[state.colMap.order_id]).filter((v) => v !== null && v !== undefined && v !== "")).size;
    }
    return rows.length;
  }

  function groupMetric(rows, keyFn, metric = "revenue") {
    const buckets = new Map();
    for (const r of rows) {
      const rawKey = keyFn(r);
      const key = rawKey !== null && rawKey !== undefined && String(rawKey).trim() !== "" ? String(rawKey) : "Unknown";
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(r);
    }

    const entries = [];
    for (const [key, list] of buckets.entries()) {
      let val = 0;
      if (metric === "revenue") {
        val = list.reduce((s, x) => s + (x._revenue || 0), 0);
      } else if (metric === "profit") {
        val = list.reduce((s, x) => s + (x._profit || 0), 0);
      } else if (metric === "orders") {
        val = countOrders(list);
      }
      entries.push([key, val]);
    }
    return entries;
  }

  function setChartEmptyMessage(canvasId, message) {
    const msgEl = document.getElementById(`empty-${canvasId}`);
    if (msgEl) {
      msgEl.textContent = message || "";
      msgEl.style.display = message ? "flex" : "none";
    }
  }

  function destroyChart(canvasId) {
    if (state.charts[canvasId]) {
      state.charts[canvasId].destroy();
      delete state.charts[canvasId];
    }
  }

  function renderChart(canvasId, config) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    destroyChart(canvasId);

    if (typeof Chart === "undefined") {
      setChartEmptyMessage(canvasId, "Chart.js CDN unavailable offline. Connect to the internet to render charts.");
      return;
    }

    const { type, labels, datasets, isCount = false, indexAxis = "x", emptyMessage = "" } = config;
    if (!labels.length || !datasets.length) {
      setChartEmptyMessage(canvasId, emptyMessage || "No data available for this chart.");
      return;
    }

    setChartEmptyMessage(canvasId, "");
    const theme = getChartThemeColors();
    const isPie = type === "doughnut" || type === "pie";
    const formatValue = (v) => (isCount ? formatCount(v) : formatMoney(v, false));
    const formatAxisTick = (v) => (isCount ? formatCount(v) : formatMoney(v, true));

    const styledDatasets = datasets.map((ds, idx) => {
      const color = ds.color || PALETTE[idx % PALETTE.length];
      if (type === "line") {
        return {
          label: ds.label,
          data: ds.data,
          borderColor: color,
          backgroundColor: ds.fillColor || "rgba(37, 99, 235, 0.12)",
          borderWidth: 2.5,
          fill: ds.fill !== undefined ? ds.fill : true,
          tension: 0.25,
          pointRadius: 3,
          pointHoverRadius: 5,
        };
      }
      if (isPie) {
        return {
          label: ds.label,
          data: ds.data,
          backgroundColor: labels.map((_, i) => PALETTE[i % PALETTE.length]),
          borderColor: theme.pieBorder,
          borderWidth: 2,
        };
      }
      return {
        label: ds.label,
        data: ds.data,
        backgroundColor: color,
        borderRadius: 6,
      };
    });

    const xTicks = {
      color: theme.text,
      maxRotation: 40,
      minRotation: 0,
    };
    if (indexAxis === "y") {
      xTicks.callback = (v) => formatAxisTick(v);
    } else if (labels.length <= 15) {
      xTicks.autoSkip = false;
    }

    const yTicks = {
      color: theme.text,
    };
    if (indexAxis !== "y") {
      yTicks.callback = (v) => formatAxisTick(v);
    } else {
      yTicks.autoSkip = false;
    }

    state.charts[canvasId] = new Chart(canvas, {
      type,
      data: { labels, datasets: styledDatasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis,
        plugins: {
          legend: {
            display: isPie || datasets.length > 1,
            position: "bottom",
            labels: {
              color: theme.text,
              boxWidth: 12,
              padding: 14,
            },
          },
          tooltip: {
            backgroundColor: theme.tooltipBg,
            titleColor: theme.tooltipText,
            bodyColor: theme.tooltipText,
            borderColor: theme.tooltipBorder,
            borderWidth: 1,
            callbacks: {
              label: (ctx) => {
                const rawVal = isPie
                  ? ctx.parsed
                  : indexAxis === "y"
                  ? ctx.parsed.x
                  : ctx.parsed.y;
                if (isPie) {
                  const total = datasets[0].data.reduce((a, b) => a + b, 0);
                  const pct = total ? ((rawVal / total) * 100).toFixed(1) : "0.0";
                  return ` ${ctx.label}: ${formatValue(rawVal)} (${pct}%)`;
                }
                return ` ${ctx.dataset.label}: ${formatValue(rawVal)}`;
              },
            },
          },
        },
        scales: isPie
          ? {}
          : {
              x: {
                grid: {
                  display: indexAxis === "y",
                  color: theme.grid,
                },
                ticks: xTicks,
              },
              y: {
                grid: {
                  display: indexAxis !== "y",
                  color: theme.grid,
                },
                ticks: yTicks,
              },
            },
      },
    });
  }

  function updateKPIsAndInsights() {
    const filtered = state.filteredRows;
    const totalLoaded = state.rows.length;
    const summaryEl = document.getElementById("filter-summary");
    const settingsFilterEl = document.getElementById("settings-filter-state");

    if (!totalLoaded) {
      summaryEl.textContent = "No dataset loaded";
      if (settingsFilterEl) settingsFilterEl.textContent = "No dataset loaded";
      ["kpi-revenue", "kpi-orders", "kpi-aov", "kpi-profit", "kpi-margin"].forEach((id) => {
        document.getElementById(id).textContent = "—";
      });
      document.getElementById("insights-list").innerHTML =
        "<li>No dataset loaded. Upload a sales CSV to generate insights.</li>";
      return;
    }

    const summaryText = `Showing ${filtered.length.toLocaleString("en-US")} of ${totalLoaded.toLocaleString("en-US")} records`;
    summaryEl.textContent = summaryText;
    if (settingsFilterEl) settingsFilterEl.textContent = summaryText;

    const totalRev = filtered.reduce((s, r) => s + (r._revenue || 0), 0);
    const totalOrders = countOrders(filtered);
    const aov = totalOrders ? totalRev / totalOrders : 0;
    const hasProfit = state.colMap.profit !== null && filtered.some((r) => r._profit !== null);
    const totalProfit = hasProfit ? filtered.reduce((s, r) => s + (r._profit || 0), 0) : null;
    const margin = hasProfit && totalRev ? (totalProfit / totalRev) * 100 : null;

    document.getElementById("kpi-revenue").textContent = formatMoney(totalRev);
    document.getElementById("kpi-orders").textContent = formatCount(totalOrders);
    document.getElementById("kpi-aov").textContent = formatMoney(aov);
    document.getElementById("kpi-profit").textContent = hasProfit ? formatMoney(totalProfit) : "N/A";
    document.getElementById("kpi-margin").textContent = margin !== null ? `${margin.toFixed(2)}%` : "N/A";

    const insights = buildInsights(filtered, hasProfit, totalRev, totalOrders, aov, totalProfit, margin);
    document.getElementById("insights-list").innerHTML = insights.map((txt) => `<li>${txt}</li>`).join("");
  }

  function buildInsights(filtered, hasProfit, totalRev, totalOrders, aov, totalProfit, margin) {
    if (!filtered.length) return ["No records match the currently selected filters."];

    const insights = [];
    insights.push(
      `Total revenue is ${formatMoney(totalRev)} across ${formatCount(totalOrders)} orders, averaging ${formatMoney(aov)} per order.`
    );

    if (hasProfit && totalProfit !== null && margin !== null) {
      insights.push(
        `Net profit stands at ${formatMoney(totalProfit)}, delivering a ${margin.toFixed(2)}% profit margin.`
      );
    }

    const monthly = groupMetric(filtered.filter((r) => r._yearMonth), (r) => r._yearMonth, "revenue")
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (monthly.length) {
      const sortedM = [...monthly].sort((a, b) => b[1] - a[1]);
      insights.push(
        `Best-performing month is ${formatYearMonthLabel(sortedM[0][0])} (${formatMoney(sortedM[0][1])}); lowest is ${formatYearMonthLabel(sortedM[sortedM.length - 1][0])} (${formatMoney(sortedM[sortedM.length - 1][1])}).`
      );
    }

    const yearly = groupMetric(filtered.filter((r) => r._year), (r) => r._year, "revenue")
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (yearly.length > 1) {
      const first = yearly[0];
      const last = yearly[yearly.length - 1];
      const pct = first[1] ? (((last[1] - first[1]) / first[1]) * 100).toFixed(1) : "0.0";
      insights.push(
        `Annual revenue changed by ${pct}% from ${first[0]} (${formatMoney(first[1])}) to ${last[0]} (${formatMoney(last[1])}).`
      );
    }

    if (state.colMap.product) {
      const topProd = groupMetric(filtered, (r) => r[state.colMap.product], "revenue").sort((a, b) => b[1] - a[1]);
      if (topProd.length) {
        insights.push(`Top revenue product is "${topProd[0][0]}" generating ${formatMoney(topProd[0][1])}.`);
      }
    }

    if (state.colMap.category) {
      const cats = groupMetric(filtered, (r) => r[state.colMap.category], "revenue").sort((a, b) => b[1] - a[1]);
      if (cats.length) {
        const share = totalRev ? ((cats[0][1] / totalRev) * 100).toFixed(1) : "0.0";
        insights.push(`Leading category "${cats[0][0]}" contributes ${formatMoney(cats[0][1])} (${share}% of revenue).`);
      }
    }

    const geoCol = state.colMap.region || state.colMap.state;
    if (geoCol) {
      const geos = groupMetric(filtered, (r) => r[geoCol], "revenue").sort((a, b) => b[1] - a[1]);
      if (geos.length) {
        insights.push(
          `Top-performing ${geoCol} is "${geos[0][0]}" (${formatMoney(geos[0][1])}); weakest is "${geos[geos.length - 1][0]}" (${formatMoney(geos[geos.length - 1][1])}).`
        );
      }
    }

    if (state.colMap.discount && hasProfit) {
      const pairs = filtered.filter((r) => r._discount !== null && r._profit !== null);
      if (pairs.length > 2) {
        const discounted = pairs.filter((r) => r._discount > 0);
        const fullPrice = pairs.filter((r) => r._discount === 0);
        if (discounted.length && fullPrice.length) {
          const avgDisc = discounted.reduce((s, r) => s + r._profit, 0) / discounted.length;
          const avgFull = fullPrice.reduce((s, r) => s + r._profit, 0) / fullPrice.length;
          insights.push(
            `Discounted orders average ${formatMoney(avgDisc)} profit compared to ${formatMoney(avgFull)} on full-price orders.`
          );
        }
      }
    }

    return insights.slice(0, 8);
  }

  function updateTrendNotes() {
    const label = state.prefs.trendType === "bar" ? "Bar chart" : "Line chart";
    ["note-overview-trend", "note-rev-monthly", "note-orders-monthly", "note-trends-monthly"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = label;
    });
  }

  function renderActiveSectionCharts() {
    updateTrendNotes();
    const rows = state.filteredRows;
    const noDataMsg = "No dataset loaded. Upload a CSV to view charts.";
    const geoCol = state.colMap.region || state.colMap.state;
    const hasProfit = state.colMap.profit !== null && rows.some((r) => r._profit !== null);
    const trendType = state.prefs.trendType;

    const monthlyRev = rows.length
      ? groupMetric(rows.filter((r) => r._yearMonth), (r) => r._yearMonth, "revenue").sort((a, b) => a[0].localeCompare(b[0]))
      : [];
    const monthlyProfit = rows.length && hasProfit
      ? groupMetric(rows.filter((r) => r._yearMonth), (r) => r._yearMonth, "profit").sort((a, b) => a[0].localeCompare(b[0]))
      : [];
    const yearlyRev = rows.length
      ? groupMetric(rows.filter((r) => r._year), (r) => r._year, "revenue").sort((a, b) => a[0].localeCompare(b[0]))
      : [];
    const catRev = rows.length && state.colMap.category
      ? groupMetric(rows, (r) => r[state.colMap.category], "revenue").sort((a, b) => b[1] - a[1])
      : [];
    const geoRev = rows.length && geoCol
      ? groupMetric(rows, (r) => r[geoCol], "revenue").sort((a, b) => b[1] - a[1]).slice(0, 12)
      : [];

    const monthlyLabels = monthlyRev.map((x) => formatYearMonthLabel(x[0]));

    const section = state.activeSection;

    if (section === "overview") {
      const datasets = monthlyRev.length
        ? [{ label: "Revenue", data: monthlyRev.map((x) => x[1]), color: "#2563eb", fillColor: "rgba(37, 99, 235, 0.12)" }]
        : [];
      if (monthlyProfit.length) {
        datasets.push({ label: "Profit", data: monthlyProfit.map((x) => x[1]), color: "#14b8a6", fill: false });
      }
      renderChart("chart-overview-trend", {
        type: trendType,
        labels: monthlyLabels,
        datasets,
        emptyMessage: rows.length ? "Date column missing in dataset." : noDataMsg,
      });

      renderChart("chart-overview-category", {
        type: "bar",
        labels: catRev.map((x) => x[0]),
        datasets: catRev.length ? [{ label: "Revenue", data: catRev.map((x) => x[1]), color: "#0ea5e9" }] : [],
        emptyMessage: rows.length ? "Category column missing in dataset." : noDataMsg,
      });
    } else if (section === "revenue") {
      renderChart("chart-rev-category", {
        type: "bar",
        labels: catRev.map((x) => x[0]),
        datasets: catRev.length ? [{ label: "Revenue", data: catRev.map((x) => x[1]), color: "#2563eb" }] : [],
        emptyMessage: rows.length ? "Category column missing in dataset." : noDataMsg,
      });

      renderChart("chart-rev-region", {
        type: "bar",
        labels: geoRev.map((x) => x[0]),
        datasets: geoRev.length ? [{ label: "Revenue", data: geoRev.map((x) => x[1]), color: "#0ea5e9" }] : [],
        emptyMessage: rows.length ? "Region/State column missing in dataset." : noDataMsg,
      });

      renderChart("chart-rev-monthly", {
        type: trendType,
        labels: monthlyLabels,
        datasets: monthlyRev.length ? [{ label: "Revenue", data: monthlyRev.map((x) => x[1]), color: "#2563eb" }] : [],
        emptyMessage: rows.length ? "Date column missing in dataset." : noDataMsg,
      });

      const shareCol = state.colMap.segment || state.colMap.category;
      const shareData = rows.length && shareCol
        ? groupMetric(rows, (r) => r[shareCol], "revenue").sort((a, b) => b[1] - a[1])
        : [];
      renderChart("chart-rev-share", {
        type: "doughnut",
        labels: shareData.map((x) => x[0]),
        datasets: shareData.length ? [{ label: "Share", data: shareData.map((x) => x[1]) }] : [],
        emptyMessage: rows.length ? "Segment and Category columns missing in dataset." : noDataMsg,
      });
    } else if (section === "orders") {
      const monthlyOrders = rows.length
        ? groupMetric(rows.filter((r) => r._yearMonth), (r) => r._yearMonth, "orders").sort((a, b) => a[0].localeCompare(b[0]))
        : [];
      renderChart("chart-orders-monthly", {
        type: trendType,
        labels: monthlyOrders.map((x) => formatYearMonthLabel(x[0])),
        datasets: monthlyOrders.length ? [{ label: "Orders", data: monthlyOrders.map((x) => x[1]), color: "#6366f1", fillColor: "rgba(99, 102, 241, 0.12)" }] : [],
        isCount: true,
        emptyMessage: rows.length ? "Date column missing in dataset." : noDataMsg,
      });

      const catOrders = rows.length && state.colMap.category
        ? groupMetric(rows, (r) => r[state.colMap.category], "orders").sort((a, b) => b[1] - a[1])
        : [];
      renderChart("chart-orders-category", {
        type: "bar",
        labels: catOrders.map((x) => x[0]),
        datasets: catOrders.length ? [{ label: "Orders", data: catOrders.map((x) => x[1]), color: "#0ea5e9" }] : [],
        isCount: true,
        emptyMessage: rows.length ? "Category column missing in dataset." : noDataMsg,
      });

      const geoOrders = rows.length && geoCol
        ? groupMetric(rows, (r) => r[geoCol], "orders").sort((a, b) => b[1] - a[1]).slice(0, 12)
        : [];
      renderChart("chart-orders-region", {
        type: "bar",
        labels: geoOrders.map((x) => x[0]),
        datasets: geoOrders.length ? [{ label: "Orders", data: geoOrders.map((x) => x[1]), color: "#14b8a6" }] : [],
        isCount: true,
        emptyMessage: rows.length ? "Region/State column missing in dataset." : noDataMsg,
      });

      const yearlyOrders = rows.length
        ? groupMetric(rows.filter((r) => r._year), (r) => r._year, "orders").sort((a, b) => a[0].localeCompare(b[0]))
        : [];
      renderChart("chart-orders-yearly", {
        type: "bar",
        labels: yearlyOrders.map((x) => x[0]),
        datasets: yearlyOrders.length ? [{ label: "Orders", data: yearlyOrders.map((x) => x[1]), color: "#2563eb" }] : [],
        isCount: true,
        emptyMessage: rows.length ? "Date/Year column missing in dataset." : noDataMsg,
      });
    } else if (section === "trends") {
      renderChart("chart-trends-monthly", {
        type: trendType,
        labels: monthlyLabels,
        datasets: monthlyRev.length ? [{ label: "Monthly Revenue", data: monthlyRev.map((x) => x[1]), color: "#2563eb" }] : [],
        emptyMessage: rows.length ? "Date column missing in dataset." : noDataMsg,
      });

      renderChart("chart-trends-yearly", {
        type: "bar",
        labels: yearlyRev.map((x) => x[0]),
        datasets: yearlyRev.length ? [{ label: "Yearly Revenue", data: yearlyRev.map((x) => x[1]), color: "#14b8a6" }] : [],
        emptyMessage: rows.length ? "Date/Year column missing in dataset." : noDataMsg,
      });
    } else if (section === "products") {
      const topProducts = rows.length && state.colMap.product
        ? groupMetric(rows, (r) => r[state.colMap.product], "revenue").sort((a, b) => b[1] - a[1]).slice(0, 10)
        : [];
      renderChart("chart-top-products", {
        type: "bar",
        labels: topProducts.map((x) => x[0]),
        datasets: topProducts.length ? [{ label: "Revenue", data: topProducts.map((x) => x[1]), color: "#6366f1" }] : [],
        indexAxis: "y",
        emptyMessage: rows.length ? "Product column missing in dataset." : noDataMsg,
      });

      renderChart("chart-cat-sales", {
        type: "bar",
        labels: catRev.map((x) => x[0]),
        datasets: catRev.length ? [{ label: "Revenue", data: catRev.map((x) => x[1]), color: "#2563eb" }] : [],
        emptyMessage: rows.length ? "Category column missing in dataset." : noDataMsg,
      });

      const shareCol = state.colMap.category || state.colMap.segment;
      document.getElementById("products-share-title").textContent =
        state.colMap.category ? "Category Share" : "Segment Share";
      const shareData = rows.length && shareCol
        ? groupMetric(rows, (r) => r[shareCol], "revenue").sort((a, b) => b[1] - a[1])
        : [];
      renderChart("chart-cat-share", {
        type: "pie",
        labels: shareData.map((x) => x[0]),
        datasets: shareData.length ? [{ label: "Revenue Share", data: shareData.map((x) => x[1]) }] : [],
        emptyMessage: rows.length ? "Category and Segment columns missing in dataset." : noDataMsg,
      });
    } else if (section === "regions") {
      renderChart("chart-region-sales", {
        type: "bar",
        labels: geoRev.map((x) => x[0]),
        datasets: geoRev.length ? [{ label: "Revenue", data: geoRev.map((x) => x[1]), color: "#2563eb" }] : [],
        emptyMessage: rows.length ? "Region/State column missing in dataset." : noDataMsg,
      });

      renderChart("chart-region-share", {
        type: "doughnut",
        labels: geoRev.map((x) => x[0]),
        datasets: geoRev.length ? [{ label: "Regional Share", data: geoRev.map((x) => x[1]) }] : [],
        emptyMessage: rows.length ? "Region/State column missing in dataset." : noDataMsg,
      });
    }
  }

  function applyFiltersAndRender() {
    state.filteredRows = getFilteredRows();
    updateKPIsAndInsights();
    renderActiveSectionCharts();
  }

  function resetAllFilters() {
    document.getElementById("filter-year").value = "ALL";
    document.getElementById("filter-category").value = "ALL";
    document.getElementById("filter-region").value = "ALL";
    applyFiltersAndRender();
  }

  function switchSection(sectionName) {
    state.activeSection = sectionName;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-section") === sectionName);
    });
    document.querySelectorAll(".page-section").forEach((sec) => {
      const isMatch = sec.id === `section-${sectionName}`;
      sec.classList.toggle("active", isMatch);
      sec.hidden = !isMatch;
    });

    const sidebar = document.getElementById("sidebar");
    if (sidebar) sidebar.classList.remove("open");

    renderActiveSectionCharts();
  }

  function renderColumnTags(columns) {
    const container = document.getElementById("diag-columns");
    if (!container) return;
    container.innerHTML = "";
    if (!columns || !columns.length) {
      const span = document.createElement("span");
      span.className = "tag tag-muted";
      span.textContent = "None";
      container.appendChild(span);
      return;
    }
    columns.forEach((col) => {
      const span = document.createElement("span");
      span.className = "tag";
      span.textContent = col;
      container.appendChild(span);
    });
  }

  function setEmptyDataState() {
    state.rows = [];
    state.filteredRows = [];
    state.colMap = {};
    state.detectedColumns = [];
    state.sourceLabel = "None";

    document.getElementById("dataset-subtitle").textContent = "No dataset loaded";
    document.getElementById("sidebar-data-status").textContent = "No dataset loaded";
    document.getElementById("status-dot").className = "sidebar-status-dot";
    document.getElementById("diag-status").textContent = "Idle";
    document.getElementById("diag-source").textContent = "No dataset loaded";
    document.getElementById("diag-rows").textContent = "0";
    renderColumnTags([]);

    populateFilters([]);
    applyFiltersAndRender();
  }

  function loadRecords(records, label) {
    const normalized = normalizeRecords(records);
    if (!normalized.length) {
      document.getElementById("dataset-subtitle").textContent = `No valid sales rows found in ${label}`;
      return;
    }

    state.rows = normalized;
    state.sourceLabel = label;

    document.getElementById("dataset-subtitle").textContent =
      `Source: ${label} • ${normalized.length.toLocaleString("en-US")} records`;
    document.getElementById("sidebar-data-status").textContent = `${normalized.length.toLocaleString("en-US")} rows ready`;
    document.getElementById("status-dot").className = "sidebar-status-dot ready";
    document.getElementById("diag-status").textContent = "Ready";
    document.getElementById("diag-source").textContent = label;
    document.getElementById("diag-rows").textContent = normalized.length.toLocaleString("en-US");
    renderColumnTags(state.detectedColumns);

    populateFilters(normalized);
    applyFiltersAndRender();
  }

  async function autoLoadData() {
    try {
      const jsonRes = await fetch("dashboard/data.json", { cache: "no-store" });
      if (jsonRes.ok) {
        const payload = await jsonRes.json();
        if (payload.status === "ok" && Array.isArray(payload.rows) && payload.rows.length > 0) {
          loadRecords(payload.rows, payload.source || "dashboard/data.json");
          return;
        }
      }
    } catch (_err) {
      // Fall back cleanly to neutral unloaded state
    }

    setEmptyDataState();
  }

  function loadPreferences() {
    const savedCurrency = readStorage(STORAGE_KEYS.currency, "$");
    const savedFormat = readStorage(STORAGE_KEYS.numberFormat, "full");
    const savedTrend = readStorage(STORAGE_KEYS.trendType, "line");

    state.prefs.currency = ["$", "₹", "€"].includes(savedCurrency) ? savedCurrency : "$";
    state.prefs.numberFormat = savedFormat === "compact" ? "compact" : "full";
    state.prefs.trendType = savedTrend === "bar" ? "bar" : "line";

    const curSel = document.getElementById("pref-currency");
    const fmtSel = document.getElementById("pref-number-format");
    const trdSel = document.getElementById("pref-trend-type");
    if (curSel) curSel.value = state.prefs.currency;
    if (fmtSel) fmtSel.value = state.prefs.numberFormat;
    if (trdSel) trdSel.value = state.prefs.trendType;
  }

  function handleUploadedFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target.result instanceof ArrayBuffer
        ? decodeFileBuffer(ev.target.result)
        : String(ev.target.result || "");
      const parsed = parseCSV(text);
      loadRecords(parsed, file.name);
    };
    reader.readAsArrayBuffer(file);
  }

  function bindEvents() {
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchSection(btn.getAttribute("data-section")));
    });

    const mobileBtn = document.getElementById("mobile-menu-btn");
    if (mobileBtn) {
      mobileBtn.addEventListener("click", () => {
        document.getElementById("sidebar").classList.toggle("open");
      });
    }

    ["filter-year", "filter-category", "filter-region"].forEach((id) => {
      document.getElementById(id).addEventListener("change", applyFiltersAndRender);
    });

    document.getElementById("reset-filters").addEventListener("click", resetAllFilters);
    document.getElementById("settings-reset-filters").addEventListener("click", resetAllFilters);

    const fileInput = document.getElementById("csv-upload");
    fileInput.addEventListener("change", (e) => {
      const file = e.target.files[0];
      handleUploadedFile(file);
      e.target.value = "";
    });

    document.getElementById("settings-upload-btn").addEventListener("click", () => {
      fileInput.click();
    });

    document.getElementById("settings-clear-btn").addEventListener("click", setEmptyDataState);

    ["light", "dark", "system"].forEach((choice) => {
      const btn = document.getElementById(`theme-opt-${choice}`);
      if (btn) btn.addEventListener("click", () => applyTheme(choice));
    });

    if (window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) {
        mq.addEventListener("change", () => {
          if (state.themeChoice === "system") applyTheme("system");
        });
      }
    }

    document.getElementById("pref-currency").addEventListener("change", (e) => {
      state.prefs.currency = e.target.value;
      writeStorage(STORAGE_KEYS.currency, state.prefs.currency);
      applyFiltersAndRender();
    });

    document.getElementById("pref-number-format").addEventListener("change", (e) => {
      state.prefs.numberFormat = e.target.value;
      writeStorage(STORAGE_KEYS.numberFormat, state.prefs.numberFormat);
      applyFiltersAndRender();
    });

    document.getElementById("pref-trend-type").addEventListener("change", (e) => {
      state.prefs.trendType = e.target.value;
      writeStorage(STORAGE_KEYS.trendType, state.prefs.trendType);
      renderActiveSectionCharts();
    });
  }

  loadPreferences();
  applyTheme(readStorage(STORAGE_KEYS.theme, "light"));
  bindEvents();
  switchSection("overview");
  autoLoadData();
})();
