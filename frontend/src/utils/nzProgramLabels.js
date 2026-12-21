import styles from './nzProgramStyles.json'

export function nzProgramLabels(metadata) {
  return (metadata?.programs || []).map((program) => {
    const [stroke, fill, credit = false] = Object.hasOwn(styles, program.key)
      ? styles[program.key]
      : ['#64748B', '#CBD5E1']
    return { ...program, stroke, fill, credit }
  })
}
