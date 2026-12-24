`template.html` and `report.css` are copied from QuantConnect LEAN (`Report/template.html`, `Report/css/report.css`),
Copyright QuantConnect Corporation, licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
quantlean fills the same `{{$...}}` placeholders with inline SVG charts rendered in JavaScript (see ../charts.mjs) instead of the
matplotlib PNGs of the LEAN Report Creator.
