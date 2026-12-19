"""
Sales Performance & Revenue Analytics Pipeline.

Implements end-to-end data understanding, cleaning, KPI & dimensional analysis,
matplotlib/seaborn visualizations, Power BI CSV exports, and Word report generation.
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

import matplotlib.pyplot as plt
import matplotlib.ticker as mtick
import pandas as pd
import seaborn as sns
from docx import Document
from docx.shared import Inches

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)

SUPPORTED_EXTENSIONS = (".csv", ".xlsx", ".xls")

# Candidate column aliases (after snake_case normalization) for schema-agnostic detection
COLUMN_ALIASES: dict[str, list[str]] = {
    "order_id": ["order_id", "invoice_no", "invoice_id", "transaction_id", "order_number"],
    "order_date": ["order_date", "date", "invoice_date", "sales_date", "transaction_date", "ship_date"],
    "revenue": ["revenue", "sales", "total_sales", "amount", "total_amount", "net_sales", "gross_sales"],
    "quantity": ["quantity", "qty", "units", "units_sold", "order_quantity"],
    "unit_price": ["unit_price", "price", "price_each", "selling_price"],
    "profit": ["profit", "net_profit", "gross_profit", "margin"],
    "discount": ["discount", "discount_pct", "discount_rate"],
    "product": ["product_name", "product", "item", "item_name", "sku", "product_id"],
    "category": ["category", "product_category", "sub_category", "department"],
    "region": ["region", "area", "territory", "market"],
    "state": ["state", "province", "city", "country"],
    "segment": ["segment", "customer_segment", "customer_type", "channel"],
}


def to_snake_case(name: str) -> str:
    """Convert a column header to clean snake_case."""
    cleaned = re.sub(r"[^0-9a-zA-Z]+", "_", str(name).strip())
    return re.sub(r"_+", "_", cleaned).strip("_").lower()


def find_raw_dataset(raw_dir: Path) -> Path:
    """Locate the first supported dataset file inside data/raw/."""
    files = sorted(
        p for p in raw_dir.iterdir()
        if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS
    )
    if not files:
        raise FileNotFoundError(
            f"No dataset found in {raw_dir}. Place a .csv or .xlsx file in data/raw/ and re-run."
        )
    if len(files) > 1:
        logger.warning("Multiple files found in %s; loading %s", raw_dir, files[0].name)
    return files[0]


def load_raw_data(file_path: Path) -> pd.DataFrame:
    """Load CSV or Excel dataset without modifying the raw file."""
    suffix = file_path.suffix.lower()
    if suffix == ".csv":
        try:
            return pd.read_csv(file_path, encoding="utf-8")
        except UnicodeDecodeError:
            return pd.read_csv(file_path, encoding="latin1")
    return pd.read_excel(file_path)


def detect_columns(df: pd.DataFrame) -> dict[str, str | None]:
    """Map logical analytics roles to actual snake_case columns present in df."""
    cols = set(df.columns)
    mapping: dict[str, str | None] = {}
    for role, candidates in COLUMN_ALIASES.items():
        mapping[role] = next((c for c in candidates if c in cols), None)
    return mapping


def inspect_data(df: pd.DataFrame) -> dict[str, Any]:
    """Step 1: Inspect shape, columns, dtypes, summary stats, nulls, duplicates, and empty axes."""
    empty_rows = int(df.isna().all(axis=1).sum())
    empty_cols = int(df.isna().all(axis=0).sum())
    duplicates = int(df.duplicated().sum())

    summary = {
        "shape": df.shape,
        "columns": list(df.columns),
        "dtypes": df.dtypes.astype(str).to_dict(),
        "missing_values": df.isna().sum().to_dict(),
        "duplicates": duplicates,
        "empty_rows": empty_rows,
        "empty_columns": empty_cols,
        "describe": df.describe(include="all").T,
    }

    print("=== STEP 1: DATA UNDERSTANDING ===")
    print(f"Shape: {df.shape[0]} rows x {df.shape[1]} columns")
    print(f"Fully empty rows: {empty_rows} | Fully empty columns: {empty_cols}")
    print(f"Duplicate rows: {duplicates}")
    print("\nColumn Data Types & Missing Values:")
    info_df = pd.DataFrame({
        "dtype": df.dtypes.astype(str),
        "missing_count": df.isna().sum(),
        "missing_pct": (df.isna().mean() * 100).round(2),
    })
    print(info_df.to_string())
    return summary


def clean_data(df: pd.DataFrame, cleaned_path: Path) -> tuple[pd.DataFrame, dict[str, str | None], list[str]]:
    """Step 2: Clean dataset, standardize schema, engineer time/revenue features, and export CSV."""
    cleaning_log: list[str] = []
    cleaned = df.copy()

    # 1. Remove fully empty rows and columns
    rows_before, cols_before = cleaned.shape
    cleaned = cleaned.dropna(how="all", axis=0).dropna(how="all", axis=1)
    cleaning_log.append(
        f"Removed {rows_before - cleaned.shape[0]} fully empty rows and "
        f"{cols_before - cleaned.shape[1]} fully empty columns."
    )

    # 2. Drop exact duplicate rows
    dup_count = int(cleaned.duplicated().sum())
    if dup_count > 0:
        cleaned = cleaned.drop_duplicates().reset_index(drop=True)
    cleaning_log.append(f"Dropped {dup_count} exact duplicate rows.")

    # 3. Standardize column names (snake_case) and trim whitespace in text columns
    cleaned.columns = [to_snake_case(c) for c in cleaned.columns]
    for col in cleaned.select_dtypes(include=["object", "string"]).columns:
        cleaned[col] = cleaned[col].astype("string").str.strip()
    cleaning_log.append("Standardized column names to snake_case and trimmed text whitespace.")

    col_map = detect_columns(cleaned)

    # 4. Fix data types: dates -> datetime, numeric fields -> float/int
    date_col = col_map["order_date"]
    if date_col:
        cleaned[date_col] = pd.to_datetime(cleaned[date_col], errors="coerce")
        invalid_dates = int(cleaned[date_col].isna().sum())
        if invalid_dates > 0:
            cleaned = cleaned.dropna(subset=[date_col])
            cleaning_log.append(
                f"Converted '{date_col}' to datetime; dropped {invalid_dates} rows with invalid/missing dates."
            )
        else:
            cleaning_log.append(f"Converted '{date_col}' to datetime (0 invalid dates).")

    for role in ("revenue", "quantity", "unit_price", "profit", "discount"):
        col = col_map[role]
        if col:
            # Strip currency symbols or commas if stored as strings
            if cleaned[col].dtype == "string" or cleaned[col].dtype == "object":
                cleaned[col] = cleaned[col].astype(str).str.replace(r"[,$]", "", regex=True)
            cleaned[col] = pd.to_numeric(cleaned[col], errors="coerce")

    # 5. Create Revenue if not present, or standardize missing revenue
    rev_col = col_map["revenue"]
    if rev_col is None and col_map["quantity"] and col_map["unit_price"]:
        cleaned["revenue"] = cleaned[col_map["quantity"]] * cleaned[col_map["unit_price"]]
        col_map["revenue"] = "revenue"
        cleaning_log.append("Created 'revenue' column as quantity * unit_price.")
    elif rev_col and rev_col != "revenue":
        cleaned["revenue"] = cleaned[rev_col]
        col_map["revenue"] = "revenue"
        cleaning_log.append(f"Created standardized 'revenue' column from '{rev_col}'.")

    # 6. Handle missing values sensibly
    if col_map["revenue"]:
        missing_rev = int(cleaned["revenue"].isna().sum())
        if missing_rev > 0:
            cleaned = cleaned.dropna(subset=["revenue"])
            cleaning_log.append(f"Dropped {missing_rev} rows with missing revenue (critical metric).")

    if col_map["discount"] and cleaned[col_map["discount"]].isna().any():
        filled_disc = int(cleaned[col_map["discount"]].isna().sum())
        cleaned[col_map["discount"]] = cleaned[col_map["discount"]].fillna(0.0)
        cleaning_log.append(f"Filled {filled_disc} missing values in '{col_map['discount']}' with 0.0.")

    for cat_role in ("product", "category", "region", "state", "segment"):
        c = col_map[cat_role]
        if c and cleaned[c].isna().any():
            n_miss = int(cleaned[c].isna().sum())
            cleaned[c] = cleaned[c].fillna("Unknown")
            cleaning_log.append(f"Filled {n_miss} missing values in '{c}' with 'Unknown'.")

    # 7. Engineer Year, Month, Month_Name
    if date_col:
        cleaned["year"] = cleaned[date_col].dt.year
        cleaned["month"] = cleaned[date_col].dt.month
        cleaned["month_name"] = cleaned[date_col].dt.strftime("%b")
        cleaning_log.append("Created 'year', 'month', and 'month_name' columns from order date.")

    cleaned_path.parent.mkdir(parents=True, exist_ok=True)
    cleaned.to_csv(cleaned_path, index=False)
    cleaning_log.append(f"Saved cleaned dataset ({cleaned.shape[0]} rows) to {cleaned_path}.")

    print("\n=== STEP 2: CLEANING & PREPROCESSING ===")
    for entry in cleaning_log:
        print(f"- {entry}")

    return cleaned, col_map, cleaning_log


def analyze_data(
    df: pd.DataFrame,
    col_map: dict[str, str | None],
    dashboard_dir: Path,
) -> tuple[dict[str, Any], list[str]]:
    """Step 3: Compute KPIs and dimensional aggregations; export Power BI CSVs."""
    dashboard_dir.mkdir(parents=True, exist_ok=True)
    results: dict[str, Any] = {}
    skipped: list[str] = []

    rev_col = col_map["revenue"]
    if not rev_col:
        skipped.append("All revenue-based analyses skipped: no revenue/sales column found.")
        return results, skipped

    total_revenue = float(df[rev_col].sum())
    order_col = col_map["order_id"]
    total_orders = int(df[order_col].nunique()) if order_col else int(len(df))
    aov = total_revenue / total_orders if total_orders > 0 else 0.0

    kpis: dict[str, float | int | None] = {
        "total_revenue": round(total_revenue, 2),
        "total_orders": total_orders,
        "average_order_value": round(aov, 2),
        "total_profit": None,
        "profit_margin_pct": None,
    }

    profit_col = col_map["profit"]
    if profit_col:
        total_profit = float(df[profit_col].sum())
        kpis["total_profit"] = round(total_profit, 2)
        kpis["profit_margin_pct"] = round((total_profit / total_revenue) * 100, 2) if total_revenue else 0.0
    else:
        skipped.append("Total Profit & Profit Margin skipped: no profit column found.")

    results["kpis"] = kpis
    pd.DataFrame([kpis]).to_csv(dashboard_dir / "kpi_summary.csv", index=False)

    # Monthly & Yearly Trends
    if {"year", "month", "month_name"}.issubset(df.columns):
        agg_cols = {rev_col: "sum"}
        if profit_col:
            agg_cols[profit_col] = "sum"

        monthly = (
            df.groupby(["year", "month", "month_name"], as_index=False)
            .agg(agg_cols)
            .sort_values(["year", "month"])
        )
        monthly["year_month"] = monthly["year"].astype(str) + "-" + monthly["month"].astype(str).str.zfill(2)
        yearly = df.groupby("year", as_index=False).agg(agg_cols).sort_values("year")

        results["monthly_sales"] = monthly
        results["yearly_sales"] = yearly
        monthly.to_csv(dashboard_dir / "monthly_sales.csv", index=False)
        yearly.to_csv(dashboard_dir / "yearly_sales.csv", index=False)
    else:
        skipped.append("Monthly & yearly sales trends skipped: no date column found.")

    # Top 10 Products
    prod_col = col_map["product"]
    if prod_col:
        top_products = (
            df.groupby(prod_col, as_index=False)[rev_col]
            .sum()
            .sort_values(rev_col, ascending=False)
            .head(10)
        )
        results["top_products"] = top_products
        top_products.to_csv(dashboard_dir / "top_10_products.csv", index=False)
    else:
        skipped.append("Top 10 products analysis skipped: no product column found.")

    # Category-wise Sales
    cat_col = col_map["category"]
    if cat_col:
        cat_sales = df.groupby(cat_col, as_index=False)[rev_col].sum().sort_values(rev_col, ascending=False)
        results["category_sales"] = cat_sales
        cat_sales.to_csv(dashboard_dir / "category_sales.csv", index=False)
    else:
        skipped.append("Category-wise sales analysis skipped: no category column found.")

    # Region / State-wise Sales
    geo_col = col_map["region"] or col_map["state"]
    if geo_col:
        geo_sales = df.groupby(geo_col, as_index=False)[rev_col].sum().sort_values(rev_col, ascending=False)
        results["geo_sales"] = geo_sales
        results["geo_col"] = geo_col
        geo_sales.to_csv(dashboard_dir / "region_state_sales.csv", index=False)
    else:
        skipped.append("Region/state-wise sales skipped: no region or state column found.")

    # Customer Segment Analysis
    seg_col = col_map["segment"]
    if seg_col:
        seg_agg = {rev_col: "sum"}
        if profit_col:
            seg_agg[profit_col] = "sum"
        seg_sales = df.groupby(seg_col, as_index=False).agg(seg_agg).sort_values(rev_col, ascending=False)
        results["segment_sales"] = seg_sales
        seg_sales.to_csv(dashboard_dir / "segment_sales.csv", index=False)
    else:
        skipped.append("Customer segment analysis skipped: no segment column found.")

    # Discount vs Profit Impact
    disc_col = col_map["discount"]
    if disc_col and profit_col:
        corr = float(df[disc_col].corr(df[profit_col]))
        results["discount_profit_corr"] = round(corr, 4)
        disc_summary = df[[disc_col, profit_col, rev_col]].copy()
        disc_summary["discount_band"] = pd.cut(
            disc_summary[disc_col],
            bins=[-0.001, 0.0, 0.1, 0.2, 0.5, 1.0],
            labels=["0%", "1-10%", "11-20%", "21-50%", ">50%"],
        )
        band_df = disc_summary.groupby("discount_band", observed=False, as_index=False).agg(
            avg_profit=(profit_col, "mean"),
            total_profit=(profit_col, "sum"),
            orders=(rev_col, "count"),
        )
        results["discount_impact"] = band_df
        band_df.to_csv(dashboard_dir / "discount_vs_profit.csv", index=False)
    else:
        skipped.append("Discount vs profit impact skipped: requires both discount and profit columns.")

    print("\n=== STEP 3: ANALYSIS & KPIs ===")
    for k, v in kpis.items():
        print(f"- {k}: {v}")
    if skipped:
        print("\nSkipped Analyses:")
        for s in skipped:
            print(f"- {s}")

    return results, skipped


def create_visualizations(
    df: pd.DataFrame,
    col_map: dict[str, str | None],
    results: dict[str, Any],
    visuals_dir: Path,
) -> list[Path]:
    """Step 4: Generate and save matplotlib/seaborn charts as PNGs in visuals/."""
    visuals_dir.mkdir(parents=True, exist_ok=True)
    sns.set_theme(style="whitegrid", palette="deep")
    saved_charts: list[Path] = []
    rev_col = col_map["revenue"]
    if not rev_col:
        return saved_charts

    # 1. Line chart: Monthly & Yearly Sales Trend
    if "monthly_sales" in results and "yearly_sales" in results:
        fig, axes = plt.subplots(1, 2, figsize=(14, 5))
        monthly = results["monthly_sales"]
        yearly = results["yearly_sales"]

        sns.lineplot(data=monthly, x="year_month", y=rev_col, marker="o", ax=axes[0], color="#1f77b4")
        axes[0].set_title("Monthly Sales Trend", fontsize=13, fontweight="bold")
        axes[0].set_xlabel("Year-Month")
        axes[0].set_ylabel("Revenue")
        axes[0].tick_params(axis="x", rotation=45)
        axes[0].yaxis.set_major_formatter(mtick.StrMethodFormatter("${x:,.0f}"))

        sns.lineplot(data=yearly, x="year", y=rev_col, marker="s", linewidth=2.5, ax=axes[1], color="#2ca02c")
        axes[1].set_title("Yearly Sales Trend", fontsize=13, fontweight="bold")
        axes[1].set_xlabel("Year")
        axes[1].set_ylabel("Revenue")
        axes[1].xaxis.set_major_locator(mtick.MaxNLocator(integer=True))
        axes[1].yaxis.set_major_formatter(mtick.StrMethodFormatter("${x:,.0f}"))

        plt.tight_layout()
        out = visuals_dir / "monthly_yearly_sales_trend.png"
        fig.savefig(out, dpi=300)
        plt.close(fig)
        saved_charts.append(out)

    # 2. Bar chart: Top 10 Products by Revenue
    if "top_products" in results and col_map["product"]:
        top_p = results["top_products"]
        fig, ax = plt.subplots(figsize=(10, 6))
        sns.barplot(data=top_p, x=rev_col, y=col_map["product"], ax=ax, palette="viridis")
        ax.set_title("Top 10 Products by Revenue", fontsize=13, fontweight="bold")
        ax.set_xlabel("Revenue")
        ax.set_ylabel("Product")
        ax.xaxis.set_major_formatter(mtick.StrMethodFormatter("${x:,.0f}"))
        plt.tight_layout()
        out = visuals_dir / "top_10_products_revenue.png"
        fig.savefig(out, dpi=300)
        plt.close(fig)
        saved_charts.append(out)

    # 3. Bar chart: Category-wise Sales
    if "category_sales" in results and col_map["category"]:
        cat_df = results["category_sales"]
        fig, ax = plt.subplots(figsize=(9, 5))
        sns.barplot(data=cat_df, x=col_map["category"], y=rev_col, ax=ax, palette="Blues_d")
        ax.set_title("Category-wise Sales Revenue", fontsize=13, fontweight="bold")
        ax.set_xlabel("Category")
        ax.set_ylabel("Revenue")
        ax.tick_params(axis="x", rotation=25)
        ax.yaxis.set_major_formatter(mtick.StrMethodFormatter("${x:,.0f}"))
        plt.tight_layout()
        out = visuals_dir / "category_sales.png"
        fig.savefig(out, dpi=300)
        plt.close(fig)
        saved_charts.append(out)

    # 4. Pie chart: Category or Segment Share
    share_key = "segment_sales" if "segment_sales" in results else ("category_sales" if "category_sales" in results else None)
    if share_key:
        share_df = results[share_key]
        label_col = col_map["segment"] if share_key == "segment_sales" else col_map["category"]
        fig, ax = plt.subplots(figsize=(7, 7))
        ax.pie(
            share_df[rev_col],
            labels=share_df[label_col],
            autopct="%1.1f%%",
            startangle=140,
            colors=sns.color_palette("pastel"),
        )
        title_label = "Customer Segment" if share_key == "segment_sales" else "Category"
        ax.set_title(f"Revenue Share by {title_label}", fontsize=13, fontweight="bold")
        plt.tight_layout()
        out = visuals_dir / "revenue_share_pie.png"
        fig.savefig(out, dpi=300)
        plt.close(fig)
        saved_charts.append(out)

    # 5. Bar chart: Region / State-wise Sales
    if "geo_sales" in results:
        geo_df = results["geo_sales"].head(15)
        geo_col = results["geo_col"]
        fig, ax = plt.subplots(figsize=(10, 5))
        sns.barplot(data=geo_df, x=geo_col, y=rev_col, ax=ax, palette="coolwarm")
        ax.set_title(f"Sales Revenue by {geo_col.replace('_', ' ').title()}", fontsize=13, fontweight="bold")
        ax.set_xlabel(geo_col.replace("_", " ").title())
        ax.set_ylabel("Revenue")
        ax.tick_params(axis="x", rotation=35)
        ax.yaxis.set_major_formatter(mtick.StrMethodFormatter("${x:,.0f}"))
        plt.tight_layout()
        out = visuals_dir / "region_state_sales.png"
        fig.savefig(out, dpi=300)
        plt.close(fig)
        saved_charts.append(out)

    print(f"\n=== STEP 4: VISUALIZATION ===\nSaved {len(saved_charts)} charts to {visuals_dir}.")
    return saved_charts


def generate_insights(results: dict[str, Any], col_map: dict[str, str | None]) -> list[str]:
    """Derive 5-8 concise business insights from computed analytics results."""
    insights: list[str] = []
    kpis = results.get("kpis", {})
    if kpis:
        insights.append(
            f"Total revenue reached ${kpis['total_revenue']:,.2f} across {kpis['total_orders']:,} orders "
            f"(Average Order Value: ${kpis['average_order_value']:,.2f})."
        )
        if kpis.get("total_profit") is not None:
            insights.append(
                f"Overall profit was ${kpis['total_profit']:,.2f}, yielding a {kpis['profit_margin_pct']:.2f}% profit margin."
            )

    rev_col = col_map.get("revenue") or "revenue"
    if "monthly_sales" in results:
        m_df = results["monthly_sales"]
        best_m = m_df.loc[m_df[rev_col].idxmax()]
        worst_m = m_df.loc[m_df[rev_col].idxmin()]
        insights.append(
            f"Peak monthly sales occurred in {best_m['year_month']} (${best_m[rev_col]:,.2f}), "
            f"while the lowest month was {worst_m['year_month']} (${worst_m[rev_col]:,.2f})."
        )

    if "top_products" in results and col_map.get("product"):
        top_p = results["top_products"].iloc[0]
        insights.append(
            f"Top-performing product '{top_p[col_map['product']]}' generated ${top_p[rev_col]:,.2f} in revenue."
        )

    if "category_sales" in results and col_map.get("category"):
        cat_df = results["category_sales"]
        top_c = cat_df.iloc[0]
        insights.append(
            f"'{top_c[col_map['category']]}' is the leading category with ${top_c[rev_col]:,.2f} in revenue."
        )

    if "geo_sales" in results:
        geo_df = results["geo_sales"]
        geo_col = results["geo_col"]
        best_g = geo_df.iloc[0]
        weak_g = geo_df.iloc[-1]
        insights.append(
            f"Strongest {geo_col}: '{best_g[geo_col]}' (${best_g[rev_col]:,.2f}); "
            f"weakest {geo_col}: '{weak_g[geo_col]}' (${weak_g[rev_col]:,.2f})."
        )

    if "discount_profit_corr" in results:
        corr = results["discount_profit_corr"]
        direction = "negative" if corr < 0 else "positive"
        insights.append(
            f"Discount and profit show a {direction} correlation (r = {corr:.3f}), highlighting the margin impact of heavy discounting."
        )

    return insights[:8]


def build_word_report(
    report_path: Path,
    raw_summary: dict[str, Any],
    cleaning_log: list[str],
    results: dict[str, Any],
    charts: list[Path],
    insights: list[str],
    skipped: list[str],
) -> None:
    """Step 5: Generate Sales_Analytics_Report.docx with embedded charts and insights."""
    report_path.parent.mkdir(parents=True, exist_ok=True)
    doc = Document()
    doc.add_heading("Sales Performance & Revenue Analytics Report", level=0)

    doc.add_heading("1. Introduction", level=1)
    doc.add_paragraph(
        "This report presents an end-to-end analysis of sales performance, revenue trends, "
        "product and category contribution, regional distribution, and profitability."
    )

    doc.add_heading("2. Dataset Details", level=1)
    shape = raw_summary["shape"]
    doc.add_paragraph(
        f"Raw dataset dimensions: {shape[0]:,} rows x {shape[1]} columns. "
        f"Detected duplicate rows: {raw_summary['duplicates']}. "
        f"Fully empty rows/columns: {raw_summary['empty_rows']} / {raw_summary['empty_columns']}."
    )

    doc.add_heading("3. Methodology", level=1)
    for item in cleaning_log:
        doc.add_paragraph(item, style="List Bullet")

    doc.add_heading("4. Analysis & KPIs", level=1)
    kpis = results.get("kpis", {})
    for k, v in kpis.items():
        doc.add_paragraph(f"{k.replace('_', ' ').title()}: {v}", style="List Bullet")
    if skipped:
        doc.add_paragraph("Skipped Analyses (due to missing columns):")
        for s in skipped:
            doc.add_paragraph(s, style="List Bullet")

    doc.add_heading("5. Charts", level=1)
    for chart in charts:
        doc.add_paragraph(chart.stem.replace("_", " ").title())
        doc.add_picture(str(chart), width=Inches(6.0))

    doc.add_heading("6. Key Insights", level=1)
    for insight in insights:
        doc.add_paragraph(insight, style="List Bullet")

    doc.add_heading("7. Conclusion & Recommendations", level=1)
    doc.add_paragraph(
        "Focus inventory and marketing investment on top-performing categories and high-revenue products, "
        "audit discounting thresholds to protect profit margins, and launch targeted campaigns in underperforming regions."
    )

    doc.save(report_path)
    logger.info("Saved Word report to %s", report_path)


def export_dashboard_json(
    dashboard_dir: Path,
    cleaned_df: pd.DataFrame,
    col_map: dict[str, str | None],
    results: dict[str, Any],
    insights: list[str],
    skipped: list[str],
) -> Path:
    """Export aggregated metrics and cleaned records as dashboard/data.json for the web UI."""
    dashboard_dir.mkdir(parents=True, exist_ok=True)
    serializable_df = cleaned_df.copy()
    for col in serializable_df.select_dtypes(include=["datetime64[ns]", "datetimetz"]).columns:
        serializable_df[col] = serializable_df[col].dt.strftime("%Y-%m-%d")

    payload: dict[str, Any] = {
        "status": "ok",
        "source": "data/cleaned/cleaned_sales_data.csv",
        "col_map": col_map,
        "kpis": results.get("kpis", {}),
        "insights": insights,
        "skipped": skipped,
        "aggregations": {
            key: results[key].to_dict(orient="records")
            for key in (
                "monthly_sales",
                "yearly_sales",
                "top_products",
                "category_sales",
                "geo_sales",
                "segment_sales",
            )
            if key in results and hasattr(results[key], "to_dict")
        },
        "rows": serializable_df.where(serializable_df.notna(), None).to_dict(orient="records"),
    }
    out_path = dashboard_dir / "data.json"
    out_path.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")
    logger.info("Exported web dashboard data to %s", out_path)
    return out_path


def run_pipeline(project_root: Path) -> None:
    """Execute all 5 steps of the Sales Analytics pipeline."""
    raw_file = find_raw_dataset(project_root / "data" / "raw")
    raw_df = load_raw_data(raw_file)

    raw_summary = inspect_data(raw_df)
    cleaned_df, col_map, cleaning_log = clean_data(
        raw_df, project_root / "data" / "cleaned" / "cleaned_sales_data.csv"
    )
    results, skipped = analyze_data(cleaned_df, col_map, project_root / "dashboard")
    charts = create_visualizations(cleaned_df, col_map, results, project_root / "visuals")
    insights = generate_insights(results, col_map)

    print("\n=== KEY BUSINESS INSIGHTS ===")
    for i, ins in enumerate(insights, 1):
        print(f"{i}. {ins}")

    export_dashboard_json(
        project_root / "dashboard",
        cleaned_df,
        col_map,
        results,
        insights,
        skipped,
    )

    build_word_report(
        project_root / "report" / "Sales_Analytics_Report.docx",
        raw_summary,
        cleaning_log,
        results,
        charts,
        insights,
        skipped,
    )
