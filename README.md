# Sales Performance & Revenue Analytics Dashboard

## Project Overview
An end-to-end Python data analytics and Power BI preparation project that transforms raw sales data into cleaned datasets, KPI summaries, publication-ready visualizations, Power BI-ready aggregated tables, and an executive Word report.

## Dataset Source
Place any raw sales dataset (`.csv`, `.xlsx`, or `.xls`) inside `data/raw/`. The pipeline automatically detects available columns (without assuming a fixed schema) and gracefully skips any analysis whose required columns are absent.

## Tools & Technologies
- **Python 3.11+**: `pandas`, `numpy` (data cleaning & aggregation)
- **Visualization**: `matplotlib`, `seaborn`
- **Reporting**: `python-docx` (`.docx` report generation)
- **BI**: Power BI Desktop (CSV exports + DAX measures)
- **Notebook**: Jupyter (`notebooks/sales_analysis.ipynb`)

## Folder Structure
```text
sales-performance-revenue-analytics-dashboard/
├── data/
│   ├── raw/                  # Original dataset (read-only, never modified)
│   └── cleaned/              # Cleaned output (cleaned_sales_data.csv)
├── notebooks/
│   └── sales_analysis.ipynb  # Step-by-step interactive analysis notebook
├── src/
│   └── pipeline.py           # Modular, reusable analytics pipeline
├── visuals/                  # Saved PNG charts
├── dashboard/                # Power BI CSV exports + dashboard_plan.md
├── report/                   # Generated Sales_Analytics_Report.docx
├── main.py                   # CLI entry point
├── requirements.txt
└── README.md
```

## Methodology
1. **Data Understanding**: Inspect shape, column types, summary stats, missing values, duplicates, and empty rows/columns.
2. **Cleaning & Preprocessing**: Remove fully empty axes and duplicates, standardize headers to `snake_case`, trim whitespace, convert dates/numerics, handle nulls sensibly with logging, and engineer `year`, `month`, `month_name`, and `revenue`.
3. **Analysis**: Compute KPIs (`Total Revenue`, `Total Orders`, `AOV`, `Total Profit`, `Profit Margin %`), monthly/yearly trends, top 10 products, category/region/segment performance, and discount-vs-profit impact.
4. **Visualization**: Export formatted PNG charts to `visuals/`.
5. **Deliverables**: Export Power BI CSVs to `dashboard/` and compile `report/Sales_Analytics_Report.docx`.

## How to Run
```bash
pip install -r requirements.txt
# Place your raw dataset in data/raw/
python main.py
```

## Key Insights & Conclusion
Once `main.py` or `notebooks/sales_analysis.ipynb` is executed against your dataset in `data/raw/`, the pipeline automatically prints 5–8 data-driven business insights and embeds them alongside all charts into `report/Sales_Analytics_Report.docx`.
