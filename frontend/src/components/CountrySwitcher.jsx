const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || '').replace(/\/$/, '')

const COUNTRIES = [
  { id: 'us', label: 'United States', href: `${basePath}/` },
  { id: 'uk', label: 'United Kingdom', href: 'https://www.policyengine.org/uk/uk-cliff-watch' },
  { id: 'nz', label: 'New Zealand', href: `${basePath}/nz/` },
]

function CountrySwitcher({ activeCountry = 'us' }) {
  return (
    <nav className="country-switcher" aria-label="Country">
      {COUNTRIES.map((country) => {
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
