/*
 * Pure, zero-DOM multi-signal medical topic classifier for chat history.
 * Runs identically in browser and Node so every topic & edge case can be unit-tested.
 */

export const OTHER_TOPIC = 'Other topics';

export const CHAT_TOPICS = [
  { id: 'Cardiovascular', name: 'Cardiovascular', label: 'Cardiovascular', short: 'Cardio', icon: 'bi-heart-pulse' },
  { id: 'Respiratory', name: 'Respiratory', label: 'Respiratory', short: 'Resp', icon: 'bi-lungs' },
  { id: 'Renal', name: 'Renal', label: 'Renal', short: 'Renal', icon: 'bi-droplet-half' },
  { id: 'Gastrointestinal', name: 'Gastrointestinal', label: 'Gastrointestinal', short: 'GI', icon: 'bi-clipboard2-pulse' },
  { id: 'Endocrine', name: 'Endocrine', label: 'Endocrine', short: 'Endo', icon: 'bi-activity' },
  { id: 'Hematology & Oncology', name: 'Hematology & Oncology', label: 'Hematology & Oncology', short: 'Heme/Onc', icon: 'bi-droplet-fill' },
  { id: 'Neurology', name: 'Neurology', label: 'Neurology', short: 'Neuro', icon: 'bi-cpu' },
  { id: 'Psychiatry', name: 'Psychiatry', label: 'Psychiatry', short: 'Psych', icon: 'bi-chat-heart' },
  { id: 'Musculoskeletal & Dermatology', name: 'Musculoskeletal & Dermatology', label: 'Musculoskeletal & Dermatology', short: 'MSK/Derm', icon: 'bi-bandaid' },
  { id: 'Reproductive & OB/GYN', name: 'Reproductive & OB/GYN', label: 'Reproductive & OB/GYN', short: 'OB/GYN', icon: 'bi-gender-ambiguous' },
  { id: 'Immunology', name: 'Immunology', label: 'Immunology', short: 'Immuno', icon: 'bi-shield-check' },
  { id: 'Microbiology & Infectious Disease', name: 'Microbiology & Infectious Disease', label: 'Microbiology & Infectious Disease', short: 'Micro', icon: 'bi-virus' },
  { id: 'Biochemistry & Genetics', name: 'Biochemistry & Genetics', label: 'Biochemistry & Genetics', short: 'Biochem', icon: 'bi-diagram-3' },
  { id: 'Pharmacology & Toxicology', name: 'Pharmacology & Toxicology', label: 'Pharmacology & Toxicology', short: 'Pharm', icon: 'bi-capsule' },
  { id: 'Biostatistics & Ethics', name: 'Biostatistics & Ethics', label: 'Biostatistics & Ethics', short: 'Biostats', icon: 'bi-bar-chart-line' },
];

const TOPIC_BY_ID = new Map(CHAT_TOPICS.map((t) => [t.id, t]));
const TOPIC_BY_LOWER = new Map(CHAT_TOPICS.map((t) => [t.id.toLowerCase(), t.id]));

/** Legacy / external system names mapped to canonical CHAT_TOPICS (null means disambiguate from content). */
const SYSTEM_ALIASES = new Map([
  ['cardiology', 'Cardiovascular'],
  ['cardio', 'Cardiovascular'],
  ['cv', 'Cardiovascular'],
  ['cvs', 'Cardiovascular'],
  ['pulmonology', 'Respiratory'],
  ['pulmonary', 'Respiratory'],
  ['pulm', 'Respiratory'],
  ['resp', 'Respiratory'],
  ['nephrology', 'Renal'],
  ['nephro', 'Renal'],
  ['kidney', 'Renal'],
  ['gi', 'Gastrointestinal'],
  ['gastroenterology', 'Gastrointestinal'],
  ['hepatobiliary', 'Gastrointestinal'],
  ['hepatology', 'Gastrointestinal'],
  ['endocrinology', 'Endocrine'],
  ['endo', 'Endocrine'],
  ['hematology', 'Hematology & Oncology'],
  ['oncology', 'Hematology & Oncology'],
  ['heme', 'Hematology & Oncology'],
  ['heme/onc', 'Hematology & Oncology'],
  ['heme-onc', 'Hematology & Oncology'],
  ['hematology/oncology', 'Hematology & Oncology'],
  ['neuro', 'Neurology'],
  ['neuroscience', 'Neurology'],
  ['psych', 'Psychiatry'],
  ['behavioral science', 'Psychiatry'],
  ['behavioral', 'Psychiatry'],
  ['msk', 'Musculoskeletal & Dermatology'],
  ['musculoskeletal', 'Musculoskeletal & Dermatology'],
  ['dermatology', 'Musculoskeletal & Dermatology'],
  ['derm', 'Musculoskeletal & Dermatology'],
  ['rheumatology', 'Musculoskeletal & Dermatology'],
  ['orthopedics', 'Musculoskeletal & Dermatology'],
  ['reproductive', 'Reproductive & OB/GYN'],
  ['ob/gyn', 'Reproductive & OB/GYN'],
  ['obgyn', 'Reproductive & OB/GYN'],
  ['ob-gyn', 'Reproductive & OB/GYN'],
  ['obstetrics & gynecology', 'Reproductive & OB/GYN'],
  ['obstetrics', 'Reproductive & OB/GYN'],
  ['gynecology', 'Reproductive & OB/GYN'],
  ['immuno', 'Immunology'],
  ['immune', 'Immunology'],
  ['microbiology', 'Microbiology & Infectious Disease'],
  ['microbiology & infectious disease', 'Microbiology & Infectious Disease'],
  ['infectious disease', 'Microbiology & Infectious Disease'],
  ['micro', 'Microbiology & Infectious Disease'],
  ['id', 'Microbiology & Infectious Disease'],
  ['biochemistry', 'Biochemistry & Genetics'],
  ['biochem', 'Biochemistry & Genetics'],
  ['genetics', 'Biochemistry & Genetics'],
  ['molecular biology', 'Biochemistry & Genetics'],
  ['metabolism', 'Biochemistry & Genetics'],
  ['pharmacology', 'Pharmacology & Toxicology'],
  ['pharm', 'Pharmacology & Toxicology'],
  ['toxicology', 'Pharmacology & Toxicology'],
  ['tox', 'Pharmacology & Toxicology'],
  ['biostatistics', 'Biostatistics & Ethics'],
  ['biostats', 'Biostatistics & Ethics'],
  ['epidemiology', 'Biostatistics & Ethics'],
  ['ethics', 'Biostatistics & Ethics'],
  ['biostatistics, ethics & prevention', 'Biostatistics & Ethics'],
  ['public health', 'Biostatistics & Ethics'],
]);

/** Map any topic/system alias to a canonical CHAT_TOPICS id, or null if unknown/ambiguous. */
export function canonicalizeTopic(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (TOPIC_BY_ID.has(s)) return s;
  const low = s.toLowerCase();
  if (TOPIC_BY_LOWER.has(low)) return TOPIC_BY_LOWER.get(low);
  if (SYSTEM_ALIASES.has(low)) return SYSTEM_ALIASES.get(low);
  return null;
}

/** Bootstrap icon class for any topic (canonical, legacy alias, or Other topics). */
export function topicIcon(topic) {
  if (!topic || topic === OTHER_TOPIC) return 'bi-folder2';
  const canon = canonicalizeTopic(topic);
  return TOPIC_BY_ID.get(canon)?.icon || 'bi-folder2';
}

/** Short pill label for compact sidebar badges. */
export function shortTopicLabel(topic) {
  if (!topic || topic === OTHER_TOPIC) return 'Other';
  const canon = canonicalizeTopic(topic);
  return TOPIC_BY_ID.get(canon)?.short || topic;
}

/** Normalize smart typography and whitespace before regex matching. */
function normalizeText(raw) {
  return String(raw || '')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strip boilerplate suffixes from auto-generated chat titles. */
function cleanTitleText(title) {
  return normalizeText(title)
    .replace(/^booklet\s*·\s*/i, '')
    .replace(/\s*-\s*(from zero|review|recall)\s*$/i, '')
    .trim();
}

/**
 * Rule helper: [regex, weight].
 * Weights:
 *   6–7 = pathognomonic / signature multi-word phrase or high-specificity term
 *   4–5 = strong primary discipline term
 *   2–3 = supportive / contextual term
 */
const r = (pattern, weight) => [new RegExp(pattern, 'gi'), weight];

/** Curated medical ontology across all 15 canonical topics. */
const TOPIC_RULES = {
  Immunology: [
    // Signature immunoassays & antigen-antibody binding (USMLE classics)
    r('\\b(radioimmunoassay|competitive binding(?: assay)?|competitive immunoassay|elisa|enzyme-linked immunosorbent|immunoassay|immunofluorescence|ouchterlony|flow cytometry)\\b', 7),
    r('\\b(cross-react(?:ivity|ing|ive|s)?|epitope(?:s)?|paratope(?:s)?|radiolabeled antigen|unlabeled antigen|antigen-antibody|immune complex(?:es)?|hapten(?:s)?)\\b', 6.5),
    r('\\banti-[a-z0-9]+\\s+antibod(?:y|ies)\\b', 6.5),
    r('\\bantigen\\s+[a-z]\\b', 4.5),
    r('\\b(fab|fc)\\s+(region|fragment|domain|pocket|portion|receptor)\\b', 6),
    r('\\b(antibody|antibodies|immunoglobulin(?:s)?|monoclonal antibod(?:y|ies)|polyclonal antibod(?:y|ies)|hybridoma)\\b', 5),
    r('\\b(igg|iga|igm|ige|igd)\\b', 4.5),
    // Antigen presentation, MHC/HLA, lymphocytes
    r('\\b(mhc(?:\\s+class\\s+(?:i|ii|1|2))?|hla(?:-[a-z0-9]+)?|antigen presentation|antigen-presenting|apc(?:s)?|dendritic cell(?:s)?)\\b', 5.5),
    r('\\b(innate immunity|adaptive immunity|humoral immunity|cell-mediated immunity|immunology)\\b', 6),
    r('\\b(t[- ]?cell(?:s)?|b[- ]?cell(?:s)?|cd4\\+?|cd8\\+?|th1|th2|th17|treg|regulatory t|helper t|cytotoxic t|nk cell(?:s)?|natural killer|plasma cell(?:s)?)\\b', 4.5),
    r('\\b(v\\(?d\\)?j recombination|somatic hypermutation|isotype switching|class switching|affinity maturation|central tolerance|peripheral tolerance|negative selection|positive selection|aire gene)\\b', 6),
    r('\\b(germinal center|thymus|thymic selection|lymph node paracortex|peyer(?:\'s)? patch(?:es)?)\\b', 4.5),
    // Complement & cytokines
    r('\\b(complement(?: cascade| system| pathway| deficiency)?|c1q|c1 esterase|c3a|c3b|c5a|c5b-9|membrane attack complex|opsonization)\\b', 5.5),
    r('\\b(cytokine(?:s)?|interleukin(?:s)?|il-[1-9]\\d?|tnf-?(?:alpha|a)|ifn-?(?:gamma|alpha|beta)|interferon(?:s)?|chemokine(?:s)?|toll-like receptor(?:s)?|tlr\\d?|pamp(?:s)?)\\b', 4.5),
    // Hypersensitivity & autoimmunity
    r('\\b(type\\s+(?:i|ii|iii|iv|1|2|3|4)\\s+hypersensitivity|hypersensitivity(?: reaction)?|anaphylaxis|anaphylactic|arthus reaction|serum sickness|delayed-type hypersensitivity)\\b', 6),
    r('\\b(mast cell(?:s)?|degranulation|histamine release|eosinophil(?:s)?|basophil(?:s)?)\\b', 3.5),
    r('\\b(autoimmune|autoantibod(?:y|ies)|systemic lupus erythematosus|\\bsle\\b|malar rash|butterfly rash|anti-dsdna|anti-smith|anti-ro|anti-la|anti-centromere|anti-scl-70|anti-jo-1|antinuclear antibod(?:y|ies))\\b', 6),
    // Primary immunodeficiencies
    r('\\b(immunodeficienc(?:y|ies)|\\bscid\\b|severe combined immunodeficiency|bruton(?:s|\'s)?|x-linked agammaglobulinemia|digeorge(?: syndrome)?|22q11|selective iga deficiency|\\bcvid\\b|common variable immunodeficiency|hyper-igm|wiskott-aldrich|ataxia-telangiectasia|chronic granulomatous disease|\\bcgd\\b|chediak-higashi|leukocyte adhesion deficiency|job syndrome|hyper-ige)\\b', 6.5),
    // Transplant & vaccines
    r('\\b(transplant rejection|hyperacute rejection|acute rejection|chronic rejection|graft-versus-host|\\bgvhd\\b|allograft|xenograft|direct coombs|indirect coombs)\\b', 6),
    r('\\b(live attenuated vaccine|inactivated vaccine|toxoid vaccine|conjugate vaccine|passive immunity|active immunity|adjuvant)\\b', 4.5),
  ],

  'Microbiology & Infectious Disease': [
    r('\\b(microbiology|gram stain|gram-positive|gram-negative|acid-fast|ziehl-neelsen|endospore(?:s)?|bacterial spore(?:s)?|peptidoglycan|lipopolysaccharide|\\blps\\b|endotoxin|exotoxin|virulence factor(?:s)?|biofilm|quorum sensing)\\b', 6),
    r('\\b(bacterial (?:conjugation|transduction|transformation)|plasmid(?:s)?|transposon(?:s)?|bacteriophage|antibiotic spectrum|antibiotic resistance|beta-lactamase|penicillin-binding protein(?:s)?)\\b', 5.5),
    // Gram-positive & Gram-negative bacteria
    r('\\b(staphylococcus|staph(?:ylococcal)?|s\\.\\s*aureus|\\bmrsa\\b|s\\.\\s*epidermidis|s\\.\\s*saprophyticus|streptococcus|strep(?:tococcal)?|s\\.\\s*pyogenes|s\\.\\s*agalactiae|s\\.\\s*pneumoniae|viridans|enterococcus|bacillus anthracis|bacillus cereus|clostridium|clostridioides|c\\.\\s*diff(?:icile)?|c\\.\\s*tetani|c\\.\\s*botulinum|c\\.\\s*perfringens|corynebacterium|diphtheria|listeria|actinomyces|nocardia)\\b', 6),
    r('\\b(mycobacterium|m\\.\\s*tuberculosis|tuberculosis|\\btb\\b|ghon complex|caseating granuloma(?:s)?|cavitary (?:upper lobe |apical )?lesion|night sweats|leprosy|m\\.\\s*leprae|neisseria|n\\.\\s*meningitidis|n\\.\\s*gonorrhoeae|escherichia coli|e\\.\\s*coli|klebsiella|salmonella|shigella|yersinia|proteus mirabilis|pseudomonas|p\\.\\s*aeruginosa|vibrio cholerae|campylobacter|helicobacter|h\\.\\s*pylori|haemophilus influenzae|bordetella|pertussis|brucella|francisella|pasteurella|legionella|bartonella)\\b', 6),
    r('\\b(treponema|syphilis|borrelia|lyme disease|erythema migrans|leptospira|chlamydia|rickettsia|rocky mountain spotted|mycoplasma|ureaplasma|gardnerella|bacterial vaginosis)\\b', 6),
    // Viruses
    r('\\b(retrovirus|\\bhiv\\b|\\baids\\b|reverse transcriptase|\\bhbv\\b|\\bhcv\\b|\\bhav\\b|hepatitis [a-e] virus|herpes simplex|\\bhsv\\b|\\bvzv\\b|varicella|shingles|\\bebv\\b|epstein-barr|\\bcmv\\b|cytomegalovirus|hhv-8|kaposi sarcoma|parvovirus b19|adenovirus|papillomavirus|polyomavirus|jc virus|influenza virus|parainfluenza|\\brsv\\b|measles|rubeola|koplik|mumps|rubella|rabies|negri bodies|ebola|sars-cov|dengue|zika|west nile|yellow fever|poliovirus|coxsackie|enterovirus|rhinovirus|rotavirus|norovirus)\\b', 5.5),
    // Fungi & parasites
    r('\\b(mycology|fungal infection|candida|candidiasis|aspergillus|aspergillosis|cryptococcus|mucor(?:mycosis)?|rhizopus|histoplasma|blastomyces|coccidioides|paracoccidioides|sporothrix|pneumocystis|\\bpjp\\b|malassezia|dermatophyte|koh prep|sabouraud|india ink)\\b', 6),
    r('\\b(malaria|plasmodium|p\\.\\s*falciparum|p\\.\\s*vivax|toxoplasma|giardia|entamoeba|cryptosporidium|trypanosoma|chagas|leishmania|trichomonas|babesia|naegleria|taenia|diphyllobothrium|echinococcus|schistosoma|enterobius|ascaris|strongyloides|ancylostoma|necator|trichinella|wuchereria|onchocerca|helminth|protozoa)\\b', 6),
    // Lab media & clinical ID
    r('\\b(macconkey|blood agar|chocolate agar|lowenstein-jensen|catalase-positive|coagulase-positive|oxidase-positive|urease-positive|optochin|bacitracin|novobiocin|bacteremia|septicemia|infective endocarditis|meningitis|osteomyelitis|cellulitis|sepsis)\\b', 4),
    r('\\b(bacteria|bacterium|bacterial|virus|viral|pathogen|microbe|fungus|fungi|parasite|spirochete|cocci|bacilli)\\b', 3),
  ],

  'Biochemistry & Genetics': [
    // Enzyme kinetics (high precision!)
    r('\\b(michaelis-menten|lineweaver-burk|enzyme kinetics|competitive inhibition|competitive inhibitor|noncompetitive inhibition|noncompetitive inhibitor|uncompetitive inhibition|allosteric enzyme|rate-limiting enzyme)\\b', 6.5),
    r('\\b(vmax|v_max|kcat|k_cat|k_m)\\b', 6),
    r('\\bkm\\b', 4.5),
    // Core metabolic pathways
    r('\\b(glycolysis|gluconeogenesis|krebs cycle|tca cycle|citric acid cycle|tricarboxylic acid|oxidative phosphorylation|electron transport chain|atp synthase|beta-oxidation|fatty acid synthesis|ketogenesis|urea cycle|pentose phosphate pathway|hmp shunt|glycogenolysis|glycogenesis|cori cycle|pyruvate dehydrogenase|hexokinase|glucokinase|pfk-1|phosphofructokinase)\\b', 6.5),
    // Storage & inborn metabolic disorders
    r('\\b(glycogen storage|von gierke|pompe disease|cori disease|mcardle disease|lysosomal storage|tay-sachs|niemann-pick|gaucher|fabry disease|krabbe|metachromatic leukodystrophy|hurler syndrome|hunter syndrome|i-cell disease)\\b', 6.5),
    r('\\b(phenylketonuria|\\bpku\\b|maple syrup urine|alkaptonuria|homocystinuria|cystinuria|hartnup|lesch-nyhan|orotic aciduria|galactosemia|fructose intolerance|ornithine transcarbamylase|porphyria|acute intermittent porphyria|porphyria cutanea tarda|albinism|xeroderma pigmentosum)\\b', 6.5),
    // Molecular biology & genetics
    r('\\b(dna replication|dna polymerase|rna polymerase|transcription|translation|spliceosome|intron|exon|codon|anticodon|ribosome|trna|mrna|lac operon|epigenetics|histone acetylation|methylation|nucleotide excision repair|base excision repair|mismatch repair|nonhomologous end joining|pcr|polymerase chain reaction|rt-pcr|northern blot|southern blot|western blot|crispr|sanger sequencing|karyotype|fish probe)\\b', 5.5),
    r('\\b(hardy-weinberg|autosomal dominant|autosomal recessive|x-linked recessive|x-linked dominant|mitochondrial inheritance|genomic imprinting|prader-willi|angelman|uniparental disomy|trinucleotide repeat|anticipation|fragile x|robertsonian translocation|nondisjunction|mosaicism|penetrance|variable expressivity|pleiotropy|locus heterogeneity|linkage disequilibrium|pedigree)\\b', 6),
    // Vitamins, nutrition & structural proteins
    r('\\b(thiamine|vitamin b1|beriberi|wernicke-korsakoff|riboflavin|vitamin b2|niacin|vitamin b3|pellagra|pantothenic|vitamin b5|pyridoxine|vitamin b6|biotin|vitamin b7|folate deficiency|vitamin b9|cobalamin|vitamin b12|scurvy|vitamin c|collagen synthesis|elastin|fibrillin|marfan syndrome|ehlers-danlos|menkes disease|lipoprotein metabolism|chylomicron|vldl|ldl receptor|familial hypercholesterolemia)\\b', 5.5),
    r('\\b(biochemistry|genetics|enzyme(?:s)?|amino acid(?:s)?|purine|pyrimidine|nucleotide(?:s)?|chromosom(?:e|al)|mutation(?:s)?|allele(?:s)?|genotype|phenotype)\\b', 3.5),
  ],

  Cardiovascular: [
    r('\\b(atrial fibrillation|a-fib|afib|atrial flutter|ventricular fibrillation|v-fib|vfib|ventricular tachycardia|v-tach|vtach|supraventricular tachycardia|\\bsvt\\b|wolff-parkinson-white|\\bwpw\\b|torsades de pointes|av block|mobitz|wenckebach|bundle branch block|long qt|brugada)\\b', 6.5),
    r('\\b(ecg|ekg|electrocardiogram|st elevation|st depression|stemi|nstemi|myocardial infarction|acute coronary syndrome|coronary artery disease|angina|prinzmetal|troponin i|troponin t|q wave|pr interval|qrs complex|crushing chest pain|substernal chest pain|tearing chest pain)\\b', 6),
    r('\\b(cardiac tamponade|pulsus paradoxus|beck(?:\'s)? triad|kussmaul(?:\'s)? sign|pericarditis|pericardial effusion|constrictive pericarditis|myocarditis|cardiomyopathy|hypertrophic cardiomyopathy|dilated cardiomyopathy|restrictive cardiomyopathy|takotsubo)\\b', 6.5),
    r('\\b(frank-starling|pressure-volume loop|pv loop|wiggers diagram|cardiac cycle|cardiac output|ejection fraction|stroke volume|preload|afterload|contractility|starling forces|baroreceptor reflex|mean arterial pressure|total peripheral resistance|coronary blood flow|cardiac action potential|pacemaker potential|sa node|av node|purkinje)\\b', 6),
    r('\\b(heart failure|congestive heart failure|\\bchf\\b|\\bhfref\\b|\\bhfpef\\b|systolic dysfunction|diastolic dysfunction|orthopnea|paroxysmal nocturnal dyspnea|jugular venous pressure|\\bjvp\\b|s3 gallop|s4 gallop|splitting of s2)\\b', 5.5),
    r('\\b(aortic stenosis|aortic regurgitation|mitral stenosis|mitral regurgitation|mitral valve prolapse|tricuspid regurgitation|pulmonic stenosis|heart murmur(?:s)?|systolic murmur|diastolic murmur|holosystolic|crescendo-decrescendo|opening snap)\\b', 6.5),
    r('\\b(tetralogy of fallot|ventricular septal defect|\\bvsd\\b|atrial septal defect|\\basd\\b|patent ductus arteriosus|\\bpda\\b|coarctation of the aorta|transposition of the great|truncus arteriosus|eisenmenger|aortic dissection|unequal blood pressure(?:s)?|abdominal aortic aneurysm|\\baaa\\b|thoracic aortic aneurysm|pulsatile abdominal mass|atherosclerosis|hypertension|hypertensive emergency)\\b', 5.5),
    r('\\b(cardiogenic shock|hypovolemic shock|distributive shock|obstructive shock|takayasu|giant cell arteritis|temporal arteritis|kawasaki disease|polyarteritis nodosa|buerger disease|raynaud|deep vein thrombosis|\\bdvt\\b|peripheral arterial disease|claudication)\\b', 5),
    r('\\b(cardiovascular|cardiology|myocardium|myocardial|ventricular|atrial|coronary|aorta|aortic|mitral|tricuspid|pericardium|endocardium|arrhythmia|bradycardia|tachycardia)\\b', 3.5),
  ],

  Respiratory: [
    r('\\b(asthma|bronchial asthma|\\bcopd\\b|emphysema|chronic bronchitis|spirometry|fev1|fvc|fev1/fvc|flow-volume loop|obstructive lung|restrictive lung|forced expiratory|residual volume|total lung capacity|functional residual capacity)\\b', 6.5),
    r('\\b(alveolar gas equation|a-a gradient|dlco|diffusing capacity|v/q mismatch|ventilation-perfusion|physiologic shunt|dead space|bohr effect|haldane effect|oxygen-hemoglobin dissociation|2,3-bpg|lung compliance|surfactant|hyaline membrane|neonatal respiratory distress|airway resistance|hysteresis)\\b', 6.5),
    r('\\b(pulmonary embolism|pulmonary hypertension|cor pulmonale|\\bards\\b|acute respiratory distress syndrome|pneumothorax|tension pneumothorax|pleural effusion|light(?:\'s)? criteria|chylothorax|hemothorax|atelectasis)\\b', 6),
    r('\\b(pulmonary fibrosis|interstitial lung disease|idiopathic pulmonary fibrosis|sarcoidosis|pneumoconiosis|asbestosis|silicosis|coal worker|berylliosis|mesothelioma|bronchiectasis|cystic fibrosis|kartagener|primary ciliary dyskinesia|hypersensitivity pneumonitis)\\b', 6),
    r('\\b(small cell lung|squamous cell lung|lung adenocarcinoma|pancoast tumor|bronchial carcinoid|pneumonia|lobar pneumonia|atypical pneumonia|lung abscess|obstructive sleep apnea|hypoxemia|hypercapnia|respiratory acidosis|respiratory alkalosis)\\b', 5),
    r('\\b(respiratory|pulmonary|pulmonology|alveolar|alveoli|bronchospasm|bronchial|bronchiole|pleura|pleural|trachea|diaphragm|wheezing|dyspnea|stridor|hemoptysis)\\b', 3.5),
  ],

  Renal: [
    // Signature renal physiology & GFR (outranks incidental drug mentions like ACEi/NSAID in GFR questions)
    r('\\b(glomerular filtration(?: rate)?|\\bgfr\\b|filtration fraction|renal plasma flow|\\brpf\\b|renal blood flow|afferent arteriole|efferent arteriole|tubuloglomerular feedback|juxtaglomerular|macula densa|glomerular basement membrane|podocyte(?:s)?|filtration barrier|inulin clearance|pah clearance)\\b', 7),
    r('\\b(nephron|proximal(?: convoluted)? tubule|\\bpct\\b|loop of henle|thick ascending limb|distal(?: convoluted)? tubule|\\bdct\\b|collecting duct|countercurrent multiplier|vasa recta|tubular reabsorption|tubular secretion|free water clearance)\\b', 6.5),
    r('\\b(nephrotic syndrome|nephritic syndrome|glomerulonephritis|minimal change disease|membranous nephropathy|\\bfsgs\\b|focal segmental glomerulosclerosis|iga nephropathy|berger disease|post-streptococcal glomerulonephritis|rapidly progressive glomerulonephritis|goodpasture|alport syndrome|membranoproliferative|diabetic nephropathy|periorbital edema|frothy urine|foamy urine|cola-colored urine|tea-colored urine)\\b', 6.5),
    r('\\b(acute kidney injury|\\baki\\b|acute renal failure|acute tubular necrosis|\\batn\\b|prerenal azotemia|postrenal|acute interstitial nephritis|chronic kidney disease|\\bckd\\b|renal osteodystrophy|uremia|uremic|polycystic kidney|renal papillary necrosis|renal cell carcinoma|wilms tumor|nephrolithiasis|kidney stone(?:s)?|renal tubular acidosis|\\brta\\b)\\b', 6),
    r('\\b(anion gap|non-anion gap|mudpiles|winter(?:\'s)? formula|metabolic acidosis|metabolic alkalosis|acid-base|henderson-hasselbalch|fractional excretion of sodium|\\bfena\\b|bun:?creatinine|osmolar gap|muddy brown casts|rbc casts|wbc casts|fatty casts)\\b', 5.5),
    r('\\b(renin-angiotensin-aldosterone|\\braas\\b|bartter syndrome|gitelman syndrome|liddle syndrome|fanconi syndrome|hyperkalemia|hypokalemia|hyponatremia|hypernatremia|osmotic demyelination|nephrogenic diabetes insipidus)\\b', 5.5),
    r('\\b(renal|nephrology|kidney(?:s)?|glomerul(?:us|ar)|proteinuria|hematuria|oliguria|anuria|azotemia|creatinine|dialysis|bladder|ureter)\\b', 3.5),
  ],

  Gastrointestinal: [
    r('\\b(cirrhosis|portal hypertension|ascites|esophageal varices|caput medusae|hepatic encephalopathy|asterixis|spontaneous bacterial peritonitis|hepatorenal syndrome|child-pugh|meld score)\\b', 6.5),
    r('\\b(bilirubin|jaundice|unconjugated hyperbilirubinemia|conjugated hyperbilirubinemia|gilbert syndrome|crigler-najjar|dubin-johnson|rotor syndrome|kernicterus|liver function test(?:s)?|\\blfts?\\b|alkaline phosphatase)\\b', 6),
    r('\\b(pancreatitis|acute pancreatitis|chronic pancreatitis|pancreatic adenocarcinoma|cholelithiasis|cholecystitis|choledocholithiasis|ascending cholangitis|charcot(?:\'s)? triad|reynolds pentad|gallstone(?:s)?|murphy(?:\'s)? sign|primary biliary cholangitis|primary sclerosing cholangitis)\\b', 6.5),
    r('\\b(celiac disease|malabsorption|steatorrhea|tropical sprue|whipple disease|lactose intolerance|inflammatory bowel disease|\\bibd\\b|crohn(?:\'s)? disease|ulcerative colitis|toxic megacolon|irritable bowel syndrome)\\b', 6.5),
    r('\\b(gerd|gastroesophageal reflux|barrett(?:\'s)? esophagus|achalasia|esophageal stricture|mallory-weiss|boerhaave|zenker diverticulum|peptic ulcer|duodenal ulcer|gastric ulcer|zollinger-ellison|gastrinoma|gastritis|menetrier|gastric cancer)\\b', 6),
    r('\\b(appendicitis|diverticulitis|diverticulosis|meckel(?:\'s)? diverticulum|intussusception|volvulus|hirschsprung|pyloric stenosis|small bowel obstruction|mesenteric ischemia|angiodysplasia|colorectal cancer|lynch syndrome|familial adenomatous polyposis|peutz-jeghers|wilson disease|hemochromatosis|alpha-1 antitrypsin|fatty liver|nafld|nash|autoimmune hepatitis|budd-chiari|reye syndrome)\\b', 6),
    r('\\b(gastrin|secretin|cholecystokinin|\\bcck\\b|somatostatin|motilin|intrinsic factor|parietal cell(?:s)?|chief cell(?:s)?|kupffer cell(?:s)?|ito cell(?:s)?|bile acid(?:s)?|enterohepatic|myenteric plexus|meissner plexus)\\b', 5),
    r('\\b(gastrointestinal|gastroenterology|hepatobiliary|hepatology|esophagus|esophageal|stomach|duodenum|jejunum|ileum|colon|colonic|rectum|liver|hepatic|biliary|gallbladder|pancreas|pancreatic|dysphagia|hematemesis|melena|hematochezia)\\b', 3.5),
  ],

  Endocrine: [
    // Signature DKA / diabetes / Kussmaul
    r('\\b(diabetic ketoacidosis|\\bdka\\b|kussmaul(?: breathing| respiration)?|hyperosmolar hyperglycemic|\\bhhs\\b|diabetes mellitus|type 1 diabetes|type 2 diabetes|insulin resistance|insulin deficiency|beta-hydroxybutyrate|acetoacetate|c-peptide|hba1c|hemoglobin a1c|islets of langerhans|beta cells of pancreas)\\b', 7),
    r('\\b(thyroid|hyperthyroidism|hypothyroidism|graves(?:\'s)? disease|hashimoto(?:\'s)?|thyroiditis|de quervain|thyroid storm|myxedema coma|goiter|papillary thyroid|follicular thyroid|medullary thyroid|anaplastic thyroid|\\btsh\\b|thyroxine|triiodothyronine|thyroglobulin|wolff-chaikoff|jod-basedow)\\b', 6.5),
    r('\\b(cushing(?:\'s)? syndrome|cushing(?:\'s)? disease|addison(?:\'s)? disease|adrenal insufficiency|adrenal crisis|waterhouse-friderichsen|pheochromocytoma|metanephrines|primary hyperaldosteronism|conn(?:\'s)? syndrome|congenital adrenal hyperplasia|21-hydroxylase|11-beta-hydroxylase|17-alpha-hydroxylase|dexamethasone suppression|cortisol|\\bacth\\b)\\b', 6.5),
    r('\\b(parathyroid|hyperparathyroidism|hypoparathyroidism|pseudohypoparathyroidism|\\bpth\\b|pthrp|chvostek|trousseau|hypercalcemia|hypocalcemia|calcitonin|osteitis fibrosa cystica)\\b', 6),
    r('\\b(pituitary adenoma|prolactinoma|acromegaly|gigantism|sheehan syndrome|empty sella|craniopharyngioma|panhypopituitarism|hypothalamic-pituitary|\\bhpa axis\\b|anterior pituitary|posterior pituitary|\\bsiadh\\b|diabetes insipidus|central diabetes insipidus|\\badh\\b|vasopressin|oxytocin)\\b', 6),
    r('\\b(multiple endocrine neoplasia|men\\s*1|men\\s*2a|men\\s*2b|carcinoid syndrome|insulinoma|glucagonoma|vipoma|somatostatinoma)\\b', 6.5),
    r('\\b(endocrine|endocrinology|insulin|glucagon|hyperglycemia|hypoglycemia|hormone(?:s)?|adrenal|hypothalamus|pituitary|aldosterone|thyroid)\\b', 3.5),
  ],

  'Hematology & Oncology': [
    r('\\b(iron deficiency anemia|microcytic anemia|macrocytic anemia|megaloblastic anemia|pernicious anemia|aplastic anemia|sideroblastic anemia|anemia of chronic disease|hemolytic anemia|hereditary spherocytosis|g6pd deficiency|heinz bodies|bite cells|sickle cell|vaso-occlusive|autosplenectomy|howell-jolly|thalassemia|paroxysmal nocturnal hemoglobinuria|\\bpnh\\b|warm autoimmune hemolytic|cold agglutinin)\\b', 6.5),
    r('\\b(coagulation cascade|hemostasis|prothrombin time|\\bptt\\b|\\baptt\\b|\\binr\\b|bleeding time|thrombocytopenia|\\bitp\\b|\\bttp\\b|\\bhus\\b|hemolytic uremic|disseminated intravascular coagulation|\\bdic\\b|von willebrand|hemophilia [ab]|factor v leiden|antiphospholipid|protein c deficiency|protein s deficiency|antithrombin iii|virchow(?:\'s)? triad|schistocyte(?:s)?)\\b', 6.5),
    r('\\b(leukemia|\\baml\\b|\\ball\\b|\\bcml\\b|\\bcll\\b|auer rods|philadelphia chromosome|bcr-abl|hairy cell leukemia|acute promyelocytic|myelodysplastic|polycythemia vera|essential thrombocythemia|myelofibrosis|jak2)\\b', 6.5),
    r('\\b(lymphoma|hodgkin(?:s|\'s)?|reed-sternberg|non-hodgkin|burkitt lymphoma|follicular lymphoma|mantle cell|diffuse large b-cell|\\bdlbcl\\b|multiple myeloma|bence jones|m-spike|rouleaux|\\bmgus\\b|waldenstrom|amyloidosis)\\b', 6.5),
    r('\\b(oncogene(?:s)?|tumor suppressor|p53|rb gene|ras gene|knudson two-hit|paraneoplastic|tumor lysis syndrome|tnm staging|metastasis|metastatic|transfusion reaction|abo incompatibility|rh incompatibility|ferritin|tibc|transferrin|hepcidin|reticulocyte|erythropoietin|hematopoiesis|bone marrow biopsy)\\b', 5.5),
    r('\\b(hematology|oncology|anemia|hemolysis|hemoglobin|platelet(?:s)?|coagulation|clotting|thrombosis|malignancy|neoplasia|carcinoma|sarcoma)\\b', 3.5),
  ],

  Neurology: [
    r('\\b(myasthenia gravis|lambert-eaton|neuromuscular junction|\\bnmj\\b|guillain-barre|multiple sclerosis|oligoclonal bands|demyelinating|charcot-marie-tooth|amyotrophic lateral sclerosis|\\bals\\b|motor neuron disease)\\b', 6.5),
    r('\\b(stroke|cerebrovascular accident|\\bcva\\b|transient ischemic attack|\\btia\\b|mca stroke|aca stroke|pca stroke|wallenberg|lateral medullary|medial medullary|circle of willis|subarachnoid hemorrhage|epidural hematoma|subdural hematoma|intracerebral hemorrhage|berry aneurysm|lacunar infarct)\\b', 6.5),
    r('\\b(intracranial pressure|\\bicp\\b|cushing(?:\'s)? triad|uncal herniation|tonsillar herniation|transtentorial|cerebral edema|normal pressure hydrocephalus|hydrocephalus|pseudotumor cerebri)\\b', 6),
    r('\\b(seizure(?:s)?|epilepsy|status epilepticus|absence seizure|tonic-clonic|juvenile myoclonic|febrile seizure|infantile spasms)\\b', 6),
    r('\\b(corticospinal tract|dorsal column(?:s)?|spinothalamic tract|brown-sequard|syringomyelia|tabes dorsalis|subacute combined degeneration|upper motor neuron|lower motor neuron|\\bumn\\b|\\blmn\\b|babinski|cauda equina|conus medullaris)\\b', 6.5),
    r('\\b(cranial nerve(?:s)?|bell(?:\'s)? palsy|trigeminal neuralgia|horner(?:\'s)? syndrome|marcus gunn|argyll robertson|internuclear ophthalmoplegia|\\bmlf\\b|broca(?:\'s)? aphasia|wernicke(?:\'s)? aphasia|conduction aphasia|hemianopia|visual pathway|papilledema)\\b', 6),
    r('\\b(parkinson(?:\'s)?|substantia nigra|huntington(?:\'s)?|alzheimer(?:\'s)?|lewy body|frontotemporal dementia|pick disease|creutzfeldt-jakob|basal ganglia|hemiballismus|cerebellar ataxia|essential tremor|migraine|cluster headache|tension headache|vertigo|meniere|nystagmus)\\b', 6),
    r('\\b(brachial plexus|erb-duchenne|klumpke|radial nerve|ulnar nerve|median nerve|peroneal nerve|sciatic nerve|neurofibromatosis|tuberous sclerosis|sturge-weber|von hippel-lindau|glioblastoma|meningioma|schwannoma|medulloblastoma|ependymoma|blood-brain barrier|action potential|saltatory conduction|myelin sheath|schwann cell|oligodendrocyte|astrocyte)\\b', 5.5),
    r('\\b(neurology|neurologic|neurological|neuron(?:s)?|axon|synapse|brainstem|cerebellum|cortex|spinal cord|csf|dementia|neuropathy|palsy|aphasia|ataxia)\\b', 3.5),
  ],

  Psychiatry: [
    r('\\b(major depressive disorder|\\bmdd\\b|sigecaps|bipolar disorder|bipolar i|bipolar ii|mania|hypomania|digfast|cyclothymia|persistent depressive|dysthymia|postpartum depression|seasonal affective)\\b', 6.5),
    r('\\b(schizophrenia|schizoaffective|schizophreniform|brief psychotic|delusional disorder|psychosis|psychotic|hallucination(?:s)?|delusion(?:s)?|negative symptoms|positive symptoms)\\b', 6.5),
    r('\\b(generalized anxiety|\\bgad\\b|panic disorder|panic attack|agoraphobia|social anxiety|specific phobia|obsessive-compulsive|\\bocd\\b|post-traumatic stress|\\bptsd\\b|acute stress disorder|adjustment disorder)\\b', 6.5),
    r('\\b(borderline personality|antisocial personality|narcissistic personality|histrionic personality|schizoid|schizotypal|paranoid personality|avoidant personality|dependent personality|personality disorder(?:s)?|cluster [abc] personality)\\b', 6.5),
    r('\\b(somatic symptom disorder|illness anxiety|conversion disorder|functional neurological|factitious disorder|munchausen|malingering|dissociative identity|anorexia nervosa|bulimia nervosa|binge eating disorder)\\b', 6.5),
    r('\\b(alcohol withdrawal|delirium tremens|opioid withdrawal|substance use disorder|cocaine intoxication|pcp intoxication|neuroleptic malignant syndrome|serotonin syndrome|tardive dyskinesia|extrapyramidal|akathisia|acute dystonia)\\b', 6),
    r('\\b(adhd|attention-deficit|autism spectrum|tourette|oppositional defiant|conduct disorder|narcolepsy|orexin|rem sleep|circadian rhythm|sleep terror|insomnia)\\b', 5.5),
    r('\\b(defense mechanism(?:s)?|splitting|projection|sublimation|reaction formation|transference|countertransference|cognitive behavioral therapy|\\bcbt\\b|motivational interviewing|classical conditioning|operant conditioning|electroconvulsive therapy|suicidal ideation|delirium vs dementia)\\b', 6),
    r('\\b(psychiatry|psychiatric|depression|depressive|anxiety|suicidal|psychotherapy|antipsychotic|mood stabilizer)\\b', 4),
  ],

  'Musculoskeletal & Dermatology': [
    // MSK & Rheumatology
    r('\\b(osteoarthritis|rheumatoid arthritis|gout|pseudogout|\\bcppd\\b|ankylosing spondylitis|psoriatic arthritis|reactive arthritis|reiter syndrome|septic arthritis|polymyalgia rheumatica|fibromyalgia|systemic sclerosis|scleroderma|crest syndrome|sjogren(?:\'s)? syndrome)\\b', 6.5),
    r('\\b(osteoporosis|osteomalacia|rickets|paget disease of bone|osteogenesis imperfecta|achondroplasia|osteosarcoma|ewing sarcoma|chondrosarcoma|giant cell tumor|osteoid osteoma|osteochondroma|compartment syndrome|avascular necrosis|osteoblast|osteoclast|rankl)\\b', 6.5),
    r('\\b(sarcomere|actin-myosin|excitation-contraction|skeletal muscle|rhabdomyolysis|duchenne muscular dystrophy|becker muscular dystrophy|myotonic dystrophy|polymyositis|dermatomyositis|rotator cuff|anterior cruciate|\\bacl\\b|meniscus tear|carpal tunnel|dupuytren|herniated disc|spinal stenosis|scoliosis|synovial fluid|crystal arthropathy)\\b', 6),
    // Dermatology
    r('\\b(psoriasis|atopic dermatitis|eczema|contact dermatitis|seborrheic dermatitis|acne vulgaris|rosacea|urticaria|erythema multiforme|stevens-johnson|\\bsjs\\b|toxic epidermal necrolysis|erythema nodosum|pityriasis rosea|lichen planus)\\b', 6.5),
    r('\\b(pemphigus vulgaris|bullous pemphigoid|dermatitis herpetiformis|nikolsky sign|acantholysis|desmosome|hemidesmosome|epidermis|stratum corneum|stratum basale|stratum spinosum|melanocyte|vitiligo|alopecia areata)\\b', 6.5),
    r('\\b(melanoma|basal cell carcinoma|squamous cell carcinoma of skin|actinic keratosis|seborrheic keratosis|keratoacanthoma|acanthosis nigricans|keloid|impetigo|erysipelas|necrotizing fasciitis|scabies|tinea (?:corporis|pedis|capitis|versicolor))\\b', 6),
    r('\\b(musculoskeletal|dermatology|orthopedic|fracture|joint pain|arthritis|myopathy|skin lesion|macule|papule|vesicle|bulla|pustule|plaque|pruritus|rash)\\b', 3.5),
  ],

  'Reproductive & OB/GYN': [
    r('\\b(preeclampsia|eclampsia|hellp syndrome|gestational diabetes|gestational hypertension|placenta previa|placental abruption|placenta accreta|vasa previa|ectopic pregnancy|molar pregnancy|hydatidiform mole|choriocarcinoma|postpartum hemorrhage|uterine atony|preterm labor|\\bpprom\\b|chorioamnionitis|apgar score|fetal heart rate|variable decelerations|late decelerations|oligohydramnios|polyhydramnios)\\b', 6.5),
    r('\\b(menstrual cycle|follicular phase|luteal phase|ovulation|lh surge|amenorrhea|polycystic ovary|\\bpcos\\b|endometriosis|adenomyosis|leiomyoma|uterine fibroid(?:s)?|endometrial cancer|endometrial hyperplasia|cervical cancer|pap smear|ovarian cancer|ovarian torsion|ovarian cyst|dermoid cyst|teratoma|granulosa cell|dysgerminoma|yolk sac tumor|bartholin|pelvic inflammatory disease)\\b', 6.5),
    r('\\b(breast cancer|fibroadenoma|mastitis|phyllodes|intraductal papilloma|paget disease of the breast|ductal carcinoma|lobular carcinoma|contraception|oral contraceptive|menopause|infertility|beta-hcg|\\bhcg\\b|estrogen|progesterone)\\b', 5.5),
    r('\\b(spermatogenesis|sertoli cell|leydig cell|cryptorchidism|testicular torsion|varicocele|hydrocele|epididymitis|orchitis|testicular cancer|seminoma|benign prostatic hyperplasia|\\bbph\\b|prostate cancer|\\bpsa\\b|erectile dysfunction|hypospadias|epispadias|priapism)\\b', 6),
    r('\\b(mullerian|wolffian|turner syndrome|klinefelter syndrome|androgen insensitivity|5-alpha reductase|sexual differentiation|embryology|gastrulation|neural tube defect|pharyngeal arch(?:es)?|branchial cleft|teratogen(?:ic|icity)?|prenatal)\\b', 5.5),
    r('\\b(obstetrics|gynecology|ob/gyn|obgyn|pregnancy|pregnant|trimester|placenta|placental|uterus|uterine|ovary|ovarian|cervix|cervical|vaginal|fetal|fetus|labor and delivery|breast mass|prostate|testicular)\\b', 4),
  ],

  'Pharmacology & Toxicology': [
    // Pharmacokinetics & pharmacodynamics
    r('\\b(pharmacokinetics|pharmacodynamics|volume of distribution|first-pass metabolism|bioavailability|zero-order kinetics|first-order kinetics|loading dose|maintenance dose|steady state|therapeutic index|ed50|td50|ld50|ec50|emax|dose-response curve|partial agonist|full agonist|inverse agonist|competitive antagonist|noncompetitive antagonist|irreversible antagonist|phase i metabolism|phase ii metabolism|cyp450|cytochrome p450|cyp inducer|cyp inhibitor|drug interaction(?:s)?)\\b', 7),
    r('\\b(half-life|t1/2|clearance|potency vs efficacy|mechanism of action|adverse effect(?:s)?|side effect(?:s)?|black box warning)\\b', 4),
    // Autonomic pharmacology
    r('\\b(autonomic pharmacology|autonomic drugs|sympathomimetic|sympatholytic|parasympathomimetic|cholinomimetic|anticholinergic|antimuscarinic|muscarinic|nicotinic receptor|adrenergic receptor|beta-blocker(?:s)?|beta blocker(?:s)?|alpha-blocker(?:s)?|propranolol|metoprolol|atenolol|carvedilol|labetalol|esmolol|prazosin|tamsulosin|phenoxybenzamine|phentolamine|clonidine|isoproterenol|dobutamine|phenylephrine|albuterol|atropine|scopolamine|ipratropium|pilocarpine|bethanechol|neostigmine|physostigmine|pyridostigmine|edrophonium)\\b', 5.5),
    // Major drug classes (calibrated so physiology-first queries like "GFR ACEi vs NSAID" still go to Renal)
    r('\\b(ace inhibitor(?:s)?|angiotensin receptor blocker|lisinopril|enalapril|captopril|losartan|valsartan|calcium channel blocker|amlodipine|nifedipine|verapamil|diltiazem|loop diuretic|furosemide|bumetanide|ethacrynic|thiazide|hydrochlorothiazide|chlorthalidone|acetazolamide|spironolactone|eplerenone|amiloride|triamterene|mannitol|nitroglycerin|hydralazine|nitroprusside|digoxin|amiodarone|procainamide|quinidine|flecainide|adenosine|statin(?:s)?|atorvastatin|ezetimibe|cholestyramine|pcsk9)\\b', 4.5),
    r('\\b(acei|arb|nsaid(?:s)?|diuretic(?:s)?|aspirin|ibuprofen|naproxen|indomethacin|ketorolac|celecoxib|acetaminophen|heparin|enoxaparin|warfarin|dabigatran|rivaroxaban|apixaban|clopidogrel|alteplase)\\b', 3),
    r('\\b(opioid(?:s)?|morphine|fentanyl|methadone|buprenorphine|naloxone|naltrexone|local anesthetic|lidocaine|bupivacaine|propofol|ketamine|etomidate|sevoflurane|halothane|succinylcholine|rocuronium|dantrolene|malignant hyperthermia)\\b', 5),
    r('\\b(penicillin(?:s)?|amoxicillin|ampicillin|piperacillin|nafcillin|oxacillin|clavulanate|tazobactam|cephalosporin(?:s)?|ceftriaxone|cefepime|carbapenem|imipenem|meropenem|aztreonam|vancomycin|daptomycin|linezolid|aminoglycoside|gentamicin|tetracycline|doxycycline|macrolide|azithromycin|erythromycin|clindamycin|chloramphenicol|fluoroquinolone|ciprofloxacin|levofloxacin|sulfonamide|trimethoprim|tmp-smx|metronidazole|isoniazid|rifampin|pyrazinamide|ethambutol|amphotericin|fluconazole|voriconazole|caspofungin|acyclovir|ganciclovir|oseltamivir)\\b', 4.5),
    r('\\b(methotrexate|5-fluorouracil|cyclophosphamide|doxorubicin|cisplatin|vincristine|paclitaxel|imatinib|tamoxifen|trastuzumab|bevacizumab|pembrolizumab|tacrolimus|cyclosporine|sirolimus|mycophenolate|azathioprine|prednisone|dexamethasone|metformin|sulfonylurea|glp-1|sglt2|pioglitazone|omeprazole|proton pump inhibitor|ondansetron|metoclopramide|ssri|snri|maoi|tricyclic antidepressant|benzodiazepine|lithium toxicity)\\b', 4.5),
    // Toxicology & antidotes
    r('\\b(toxicology|antidote(?:s)?|overdose|poisoning|toxidrome|n-acetylcysteine|flumazenil|fomepizole|deferoxamine|dimercaprol|\\bedta\\b|succimer|penicillamine|pralidoxime|methylene blue|hydroxocobalamin|protamine sulfate|idarucizumab|cyanide poisoning|carbon monoxide poisoning|organophosphate|methanol toxicity|ethylene glycol|salicylate toxicity|lead poisoning|arsenic|mercury poisoning|iron toxicity|acetaminophen toxicity)\\b', 7),
    r('\\b(pharmacology|pharmacologic|drug class|antagonist|agonist|receptor blockade|toxicity)\\b', 4),
  ],

  'Biostatistics & Ethics': [
    r('\\b(biostatistics|epidemiology|sensitivity|specificity|positive predictive value|\\bppv\\b|negative predictive value|\\bnpv\\b|likelihood ratio|pre-test probability|post-test probability|roc curve|snnout|spin|2x2 table|contingency table)\\b', 7),
    r('\\b(odds ratio|relative risk|risk ratio|attributable risk|absolute risk reduction|\\barr\\b|relative risk reduction|\\brrr\\b|number needed to treat|\\bnnt\\b|number needed to harm|\\bnnh\\b|incidence vs prevalence|attack rate|case fatality|hazard ratio)\\b', 7),
    r('\\b(cohort study|case-control|cross-sectional|randomized controlled trial|\\brct\\b|clinical trial|meta-analysis|systematic review|forest plot|funnel plot|intention to treat|per-protocol|double-blind|crossover study)\\b', 6.5),
    r('\\b(selection bias|recall bias|berkson(?:s|\'s)?|attrition bias|lead-time bias|length-time bias|hawthorne effect|pygmalion effect|observer bias|confounding|effect modification|stratification|statistical power|p-value|type i error|type ii error|alpha error|beta error|confidence interval|null hypothesis|standard deviation|standard error|normal distribution|t-test|anova|chi-square|fisher exact|pearson|spearman|linear regression|kaplan-meier|survival analysis|internal validity|external validity)\\b', 6.5),
    r('\\b(medical ethics|bioethics|autonomy|beneficence|nonmaleficence|informed consent|decision-making capacity|competence vs capacity|surrogate decision|advance directive|living will|power of attorney|do not resuscitate|\\bdnr\\b|confidentiality|\\bhipaa\\b|tarasoff|duty to warn|emancipated minor|palliative care|hospice|breaking bad news|spikes protocol|malpractice|negligence)\\b', 7),
    r('\\b(quality improvement|root cause analysis|swiss cheese model|sentinel event|pdsa|plan-do-study-act|medicare|medicaid|capitation|fee-for-service|primary prevention|secondary prevention|tertiary prevention|quaternary prevention|screening test)\\b', 6),
    r('\\b(bias|prevalence|incidence|validity|reliability|precision|ethics|consent|capacity|statistical|epidemiologic)\\b', 3.5),
  ],
};

/** Contextual cross-topic boosters for high-precision USMLE disambiguation. */
const CONTEXT_BOOSTERS = [
  // Competitive binding radioimmunoassay (antigen X/Y + antibodies) -> unmistakable Immunology
  {
    topic: 'Immunology',
    boost: 8,
    test: (t) =>
      /\b(radioimmunoassay|competitive binding|competitive immunoassay|cross-react|epitope|radiolabeled antigen)\b/i.test(t) ||
      (/\bantigen\b/i.test(t) && /\bantibod(?:y|ies)\b/i.test(t)),
  },
  // Enzyme kinetics (Km/Vmax + inhibitor) -> unmistakable Biochemistry & Genetics
  {
    topic: 'Biochemistry & Genetics',
    boost: 7,
    test: (t) =>
      /\b(michaelis-menten|lineweaver-burk)\b/i.test(t) ||
      (/\b(km|vmax|v_max|k_m)\b/i.test(t) && /\b(inhibit|enzyme|substrate|kinetics|vmax|km)\b/i.test(t)),
  },
  // GFR + afferent/efferent/ACEi/NSAID -> Renal physiology
  {
    topic: 'Renal',
    boost: 6,
    test: (t) =>
      /\b(glomerular filtration|gfr|filtration fraction|afferent arteriole|efferent arteriole)\b/i.test(t),
  },
  // DKA / Kussmaul -> Endocrine
  {
    topic: 'Endocrine',
    boost: 7,
    test: (t) => /\b(dka|diabetic ketoacidosis|kussmaul(?: breathing| respiration)?)\b/i.test(t),
  },
  // ECG / arrhythmia / tamponade -> Cardiovascular
  {
    topic: 'Cardiovascular',
    boost: 6,
    test: (t) => /\b(atrial fibrillation|afib|stemi|pulsus paradoxus|cardiac tamponade|ecg|ekg)\b/i.test(t),
  },
  // Antidote / overdose / toxidrome / PK -> Pharmacology & Toxicology
  {
    topic: 'Pharmacology & Toxicology',
    boost: 6,
    test: (t) => /\b(pharmacokinetics|pharmacodynamics|volume of distribution|antidote|toxidrome|overdose|poisoning)\b/i.test(t),
  },
];

/** Score a single text segment against all topic rules with sublinear match saturation. */
function scoreSegment(text, segmentWeight, totals, matchedSets, fieldScores, fieldKey) {
  if (!text || !segmentWeight) return;
  for (const [topic, rules] of Object.entries(TOPIC_RULES)) {
    const matched = matchedSets.get(topic);
    for (let i = 0; i < rules.length; i++) {
      const [regex, ruleWeight] = rules[i];
      regex.lastIndex = 0;
      let count = 0;
      while (regex.exec(text) !== null) {
        count++;
        if (count >= 8) break;
      }
      if (count > 0) {
        // Sublinear saturation: repeating one incidental word 8x cannot beat 3 distinct domain terms.
        const sat = 1 + Math.log2(count) * 0.45;
        const delta = ruleWeight * segmentWeight * sat;
        totals.set(topic, (totals.get(topic) || 0) + delta);
        matched.add(i);
        if (fieldKey) {
          const fm = fieldScores.get(topic);
          fm[fieldKey] = (fm[fieldKey] || 0) + delta;
        }
      }
    }
  }
}

/** Extract markdown headings from assistant text (weighted higher than prose). */
function extractHeadings(markdown) {
  const lines = String(markdown || '').split('\n');
  const out = [];
  for (const line of lines) {
    const m = /^\s*#{1,4}\s+(.+)/.exec(line);
    if (m) out.push(m[1].trim());
  }
  return out.join(' · ');
}

/**
 * Compute full per-topic score breakdown (useful for unit tests and inspection).
 */
export function scoreChatTopics({
  title = '',
  messages = [],
  tags = [],
  concepts = [],
} = {}) {
  const totals = new Map(CHAT_TOPICS.map((t) => [t.id, 0]));
  const matchedSets = new Map(CHAT_TOPICS.map((t) => [t.id, new Set()]));
  const fieldScores = new Map(CHAT_TOPICS.map((t) => [t.id, { primary: 0, user: 0, assistant: 0 }]));

  // 1. Tags (weight 3.0) + exact canonical tag/alias boosts
  const tagList = Array.isArray(tags) ? tags : [];
  if (tagList.length) {
    for (const rawTag of tagList) {
      const tag = String(rawTag || '').replace(/^#/, '').trim();
      if (!tag) continue;
      const direct = canonicalizeTopic(tag);
      if (direct) {
        const delta = 12.0; // explicit user tag matching a discipline
        totals.set(direct, totals.get(direct) + delta);
        matchedSets.get(direct).add(`tag:${direct}`);
        fieldScores.get(direct).primary += delta;
      }
    }
    scoreSegment(normalizeText(tagList.join(' ')), 3.0, totals, matchedSets, fieldScores, 'primary');
  }

  // 2. Explicit knowledge-graph concepts/systems
  const conceptList = Array.isArray(concepts) ? concepts : [];
  const conceptNames = [];
  let conceptSystemHits = 0;
  for (const item of conceptList) {
    if (!item) continue;
    if (typeof item === 'string') {
      const direct = canonicalizeTopic(item);
      if (direct && conceptSystemHits < 4) {
        conceptSystemHits++;
        const delta = 5.5;
        totals.set(direct, totals.get(direct) + delta);
        matchedSets.get(direct).add(`concept:${direct}`);
        fieldScores.get(direct).primary += delta;
      } else {
        conceptNames.push(item);
      }
    } else if (typeof item === 'object') {
      if (item.system) {
        const direct = canonicalizeTopic(item.system);
        if (direct && conceptSystemHits < 4) {
          conceptSystemHits++;
          const delta = 5.5;
          totals.set(direct, totals.get(direct) + delta);
          matchedSets.get(direct).add(`concept:${direct}`);
          fieldScores.get(direct).primary += delta;
        }
      }
      if (item.name) conceptNames.push(String(item.name));
    }
  }
  if (conceptNames.length) {
    scoreSegment(normalizeText(conceptNames.join(' ')), 2.0, totals, matchedSets, fieldScores, 'primary');
  }

  // 3. Title (weight 2.5)
  const cleanTitle = cleanTitleText(title);
  if (cleanTitle) {
    scoreSegment(cleanTitle, 2.5, totals, matchedSets, fieldScores, 'primary');
  }

  // 4. Messages: user text (weight 2.0), assistant headings (1.5), assistant body (1.0)
  const msgList = Array.isArray(messages) ? messages : [];
  const userChunks = [];
  const aiHeadingChunks = [];
  const aiBodyChunks = [];
  for (const m of msgList) {
    if (!m) continue;
    if (typeof m === 'string') {
      userChunks.push(m.slice(0, 2500));
      continue;
    }
    const content = String(m.content || '');
    if (!content) continue;
    if (m.role === 'assistant') {
      const heads = extractHeadings(content);
      if (heads) aiHeadingChunks.push(heads.slice(0, 1000));
      aiBodyChunks.push(content.slice(0, 2500));
    } else {
      userChunks.push(content.slice(0, 2500));
    }
  }

  const userText = normalizeText(userChunks.join('\n'));
  if (userText) {
    scoreSegment(userText, 2.0, totals, matchedSets, fieldScores, 'user');
  }
  const aiHeadings = normalizeText(aiHeadingChunks.join('\n'));
  if (aiHeadings) {
    scoreSegment(aiHeadings, 1.5, totals, matchedSets, fieldScores, 'assistant');
  }
  const aiBody = normalizeText(aiBodyChunks.join('\n'));
  if (aiBody) {
    scoreSegment(aiBody, 1.0, totals, matchedSets, fieldScores, 'assistant');
  }

  // 5. Contextual high-precision USMLE boosters on primary text (title + tags + user question)
  const primaryCorpus = [cleanTitle, tagList.join(' '), userText].filter(Boolean).join(' ');
  const fullCorpus = [primaryCorpus, aiHeadings].filter(Boolean).join(' ');
  for (const b of CONTEXT_BOOSTERS) {
    if (primaryCorpus && b.test(primaryCorpus)) {
      totals.set(b.topic, totals.get(b.topic) + b.boost * 1.5);
      matchedSets.get(b.topic).add(`boost:${b.topic}`);
      fieldScores.get(b.topic).primary += b.boost * 1.5;
    } else if (fullCorpus && b.test(fullCorpus)) {
      totals.set(b.topic, totals.get(b.topic) + b.boost);
      matchedSets.get(b.topic).add(`boost:${b.topic}`);
      fieldScores.get(b.topic).assistant += b.boost;
    }
  }

  return CHAT_TOPICS.map((t, index) => ({
    topic: t.id,
    score: totals.get(t.id) || 0,
    distinct: matchedSets.get(t.id).size,
    primary: fieldScores.get(t.id).primary,
    user: fieldScores.get(t.id).user,
    index,
  })).sort((a, b) => {
    // Deterministic multi-key tie-breaking: total score -> primary (title/tags/concepts) -> distinct cues -> user score -> canonical order
    if (Math.abs(b.score - a.score) > 0.01) return b.score - a.score;
    if (Math.abs(b.primary - a.primary) > 0.01) return b.primary - a.primary;
    if (b.distinct !== a.distinct) return b.distinct - a.distinct;
    if (Math.abs(b.user - a.user) > 0.01) return b.user - a.user;
    return a.index - b.index;
  });
}

/**
 * Classify a chat into one of the 15 canonical medical topics (or OTHER_TOPIC).
 * Never overrides a user's manual edit when `subjectLocked && existingSubject` is true.
 */
export function classifyChatTopic({
  title = '',
  messages = [],
  tags = [],
  concepts = [],
  existingSubject = '',
  subjectLocked = false,
} = {}) {
  const existing = String(existingSubject || '').trim();
  if (subjectLocked && existing) return existing;

  const ranked = scoreChatTopics({ title, messages, tags, concepts });
  const best = ranked[0];
  if (best && best.score >= 2.0) return best.topic;

  // No clear textual/concept signal: preserve valid canonical existingSubject if present
  const fallback = canonicalizeTopic(existing);
  return fallback || OTHER_TOPIC;
}
