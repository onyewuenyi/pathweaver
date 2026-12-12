// Shapes of GGG's official export (github.com/grindinggear/poe2-skilltree-export).

export interface RawConnection {
  to: string;
  orbit: number;
  orbitX: number;
  orbitY: number;
}

export interface RawNode {
  id?: string;
  skill?: number;
  name?: string;
  icon?: string;
  stats?: string[];
  flavourText?: string[];
  group: number;
  orbit: number;
  orbitIndex: number;
  x?: number;
  y?: number;
  out: string[];
  in: string[];
  connections?: RawConnection[];
  isNotable?: boolean;
  isKeystone?: boolean;
  isMastery?: boolean;
  isJewelSocket?: boolean;
  isBlighted?: boolean;
  isFree?: boolean;
  isGenericAttribute?: boolean;
  isAscendancyStart?: boolean;
  isMultipleChoice?: boolean;
  isMultipleChoiceOption?: boolean;
  isMultipleChoiceVariant?: boolean;
  multipleChoiceParent?: number;
  variantEffects?: { effect: number; stats?: string[] }[];
  hideConnection?: boolean;
  ascendancyId?: string;
  activeEffectImage?: string;
  classStartIndex?: number[];
  grantedStrength?: number;
  grantedDexterity?: number;
  grantedIntelligence?: number;
  grantedPassivePoints?: number;
  unlockConstraint?: { nodes: number[]; ascendancy?: string };
}

export interface RawAscendancy {
  id: string;
  name: string | null;
  flavourText?: string;
  flavourTextColour?: string;
}

export interface RawClass {
  name: string;
  base_str: number;
  base_dex: number;
  base_int: number;
  ascendancies: RawAscendancy[];
  overridePairs?: Record<string, number>;
}

export interface RawOverride {
  id: string;
  skill: number;
  name: string;
  icon: string;
  stats: string[];
  grantedStrength?: number;
  grantedDexterity?: number;
  grantedIntelligence?: number;
}

export interface RawTree {
  tree: string;
  classes: RawClass[];
  groups: Record<string, { x: number; y: number; orbits: number[]; nodes: string[] }>;
  nodes: Record<string, RawNode>;
  skillOverrides: Record<string, RawOverride>;
  jewelSlots: number[];
  min_x: number;
  min_y: number;
  max_x: number;
  max_y: number;
}

export interface AtlasFrame {
  frame: { x: number; y: number; w: number; h: number };
}

export interface AtlasJson {
  frames: Record<string, AtlasFrame>;
  meta: { image: string; scale: string; size: { w: number; h: number } };
}
