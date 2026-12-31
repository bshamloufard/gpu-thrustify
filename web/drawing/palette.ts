const styles = getComputedStyle(document.documentElement);

function token(name: string) {
  return styles.getPropertyValue("--" + name).trim();
}

/** Ink is matter, heat is the energy of the pilot, blue is you. */
export const palette = {
  paper: token("paper"),
  ink: token("ink"),
  light: token("light"),
  hot: token("hot"),
  heat: token("heat"),
  you: token("you"),
};
