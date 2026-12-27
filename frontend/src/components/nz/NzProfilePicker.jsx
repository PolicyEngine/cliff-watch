import { formatNzd } from '../../utils/nzCurrency'

function NzProfilePicker({ profiles, selectedId, onSelect, onEnter }) {
  return (
    <section className="input-panel nz-profile-panel" aria-labelledby="nz-profiles-heading">
      <div className="nz-profile-panel-header">
        <div>
          <h2 id="nz-profiles-heading">Choose a representative New Zealand household</h2>
          <p className="nz-profile-panel-subtitle">
            Switch instantly across 9 precomputed TY2026–27 households. Profiles with paid early childhood care show Schedule 2 Childcare Subsidy step-downs.
          </p>
        </div>
        {onEnter && (
          <button type="button" className="calculate-btn nz-enter-household"
            aria-expanded={!selectedId} onClick={onEnter}>
            {selectedId ? 'Enter your household' : 'Back to sample'}
          </button>
        )}
      </div>

      <div className="nz-profile-grid" role="group" aria-label="New Zealand household profiles">
        {profiles.map((profile) => {
          const isSelected = profile.id === selectedId
          const hasCliffs = profile.refined_zone_count > 0
          return (
            <button
              key={profile.id}
              type="button"
              className={`nz-profile-card${isSelected ? ' selected' : ''}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(profile.id)}
            >
              <div className="nz-profile-card-top">
                <span className="nz-profile-card-title">{profile.title}</span>
                <span className={`nz-profile-badge${hasCliffs ? ' nz-profile-badge--cliff' : ''}`}>
                  {profile.tag}
                </span>
              </div>
              <p className="nz-profile-card-subtitle">{profile.subtitle}</p>
              <div className="nz-profile-card-meta">
                <span>Area {profile.summary.area}</span>
                <span>Rent {formatNzd(profile.summary.weekly_rent)}/wk</span>
                {profile.summary.childcare_hours_total > 0 && (
                  <span>
                    {profile.summary.childcare_hours_total}h/wk @ {formatNzd(profile.summary.childcare_hourly_fee)}/h
                  </span>
                )}
                <span>{profile.summary.benefit_label}</span>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export default NzProfilePicker
