/** Fill colour of a usage bar: green below 50%, green→amber below 80%, orange→red from 80%. */
export function usageBarBackground(pct: number): string {
  if (pct < 50) return 'linear-gradient(90deg, #4caf50, #66bb6a)';
  if (pct < 80) return 'linear-gradient(90deg, #66bb6a, #ffc107)';
  return 'linear-gradient(90deg, #ff9800, #f44336)';
}
