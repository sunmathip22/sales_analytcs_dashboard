# Power BI Dashboard Plan: Sales Performance & Revenue Analytics

## 1. Data Sources (Generated in `dashboard/` & `data/cleaned/`)
Load `data/cleaned/cleaned_sales_data.csv` as the primary fact table (`SalesData`), or connect the pre-aggregated CSVs exported by the pipeline:
- `kpi_summary.csv`
- `monthly_sales.csv`
- `yearly_sales.csv`
- `top_10_products.csv`
- `category_sales.csv`
- `region_state_sales.csv`
- `segment_sales.csv` (when segment column exists)
- `discount_vs_profit.csv` (when discount and profit columns exist)

## 2. Page Layout (16:9 Canvas)

### Top Row: Slicers & KPI Cards
- **Left Slicer Panel**:
  - `Year` (Dropdown / Tile slicer)
  - `Category` (Multi-select dropdown)
  - `Region` (Multi-select dropdown)
- **Top KPI Cards (5 Cards across top)**:
  1. **Total Revenue** (`$`)
  2. **Total Orders** (`#`)
  3. **Average Order Value (AOV)** (`$`)
  4. **Total Profit** (`$`)
  5. **Profit Margin %** (`%`)

### Middle Row: Trends & Product Performance
- **Left (60% width)**: Line Chart — *Monthly & Yearly Revenue Trend* (`year_month` on X-axis, `Total Revenue` & `Total Profit` on Y-axis).
- **Right (40% width)**: Horizontal Bar Chart — *Top 10 Products by Revenue*.

### Bottom Row: Category, Segment & Geography
- **Left (33% width)**: Clustered Column Chart — *Category-wise Sales & Profit*.
- **Center (33% width)**: Donut / Pie Chart — *Revenue Share by Customer Segment (or Category)*.
- **Right (34% width)**: Filled Map / Bar Chart — *Region & State-wise Sales*.

## 3. Core DAX Measures (for `SalesData`)

```dax
Total Revenue = SUM(SalesData[revenue])

Total Orders = DISTINCTCOUNT(SalesData[order_id])

Average Order Value = DIVIDE([Total Revenue], [Total Orders], 0)

Total Profit = SUM(SalesData[profit])

Profit Margin % = DIVIDE([Total Profit], [Total Revenue], 0)

YoY Revenue Growth % =
VAR CurrentYearRev = [Total Revenue]
VAR PrevYearRev =
    CALCULATE(
        [Total Revenue],
        SAMEPERIODLASTYEAR(SalesData[order_date])
    )
RETURN
    DIVIDE(CurrentYearRev - PrevYearRev, PrevYearRev, 0)
```

*(Note: If `order_id` is absent in your dataset, replace `DISTINCTCOUNT(SalesData[order_id])` with `COUNTROWS(SalesData)`.)*
