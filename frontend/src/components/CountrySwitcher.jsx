import Link from 'next/link'

const COUNTRIES = [
  { id: 'us', label: 'United States', href: '/', external: false },
  { id: 'uk', label: 'United Kingdom', href: 'https://www.policyengine.org/uk/uk-cliff-watch', external: true },
  { id: 'nz', label: 'New Zealand', href: '/nz/', external: false },
]

function CountrySwitcher({ activeCountry = 'us' }) {
  return (
    <nav className="country-switcher" aria-label="Country">
      {COUNTRIES.map((country) => {
        const isActive = country.id === activeCountry
        const className = `country-switcher-link${isActive ? ' active' : ''}`

        if (country.external) {
          return (
            <a
              key={country.id}
              href={country.href}
              className={className}
              aria-current={isActive ? 'page' : undefined}
            >
              {country.label}
            </a>
          )
        }

        return (
          <Link
            key={country.id}
            href={country.href}
            className={className}
            aria-current={isActive ? 'page' : undefined}
          >
            {country.label}
          </Link>
        )
      })}
    </nav>
  )
}

export default CountrySwitcher
