function buildCountries(basePath) {
  const prefix = (basePath ?? (process.env.NEXT_PUBLIC_BASE_PATH || '')).replace(/\/$/, '')
  return [
    { id: 'us', label: 'United States', href: `${prefix}/` },
    { id: 'uk', label: 'United Kingdom', href: 'https://www.policyengine.org/uk/uk-cliff-watch' },
    { id: 'nz', label: 'New Zealand', href: `${prefix}/nz/` },
  ]
}

function CountrySwitcher({ activeCountry = 'us', basePath }) {
  const countries = buildCountries(basePath)
  return (
    <nav className="country-switcher" aria-label="Country">
      {countries.map((country) => {
        const isActive = country.id === activeCountry
        const className = `country-switcher-link${isActive ? ' active' : ''}`

        if (isActive) {
          return (
            <span
              key={country.id}
              className={className}
              aria-current="page"
            >
              {country.label}
            </span>
          )
        }

        return (
          <a
            key={country.id}
            href={country.href}
            className={className}
          >
            {country.label}
          </a>
        )
      })}
    </nav>
  )
}

export default CountrySwitcher
