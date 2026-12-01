Recorded answers of the package registries, for `test/registries.test.ts`.

- `pypi-metator.json`: pypi.org's JSON for `metator`, trimmed to the fields read.
- `meat-index-*.dcf`: two entries of Bioconductor's build indexes, release and devel; the
  maintainers' names and addresses are replaced with placeholders.
- `*.svg`, `stats.tab`: Bioconductor's badges and download table for `HiContacts`, as served.
- `anaconda-metator.json`, `pypistats-metator.json`: written to the shape the shields.io badges
  read from api.anaconda.org and pypistats.org (`services/conda/conda-base.js`,
  `services/pypi/pypi-downloads.service.js`), with made-up numbers: neither host could be reached
  from where these were recorded.
