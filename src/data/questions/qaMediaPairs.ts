/**
 * Exact question-ID-keyed Question & Answer visual media pairs.
 * - `imageUrl`: spoiler-free visual clue shown with the question before reveal.
 * - `answerImageUrl`: distinct reveal image shown strictly inside the revealed answer card.
 * - Zero captions (`imageDescription`) are attached anywhere.
 */
export interface QuestionAnswerMediaPair {
  imageUrl: string;
  answerImageUrl: string;
}

export const QA_MEDIA_PAIRS: Record<string, QuestionAnswerMediaPair> = {
  // معالم حول العالم (10/10)
  'q-v5-sub-1795373580371-aiwo-100-1': {
    imageUrl: '/assets/qa/eiffel_q.jpg',
    answerImageUrl: '/assets/qa/eiffel_a.jpg',
  },
  'q-v5-sub-1795373580371-aiwo-200-2': {
    imageUrl: '/assets/qa/taj_q.jpg',
    answerImageUrl: '/assets/qa/taj_a.jpg',
  },
  'q-v5-sub-1795373580371-aiwo-300-3': {
    imageUrl: '/assets/qa/alhambra_q.jpg',
    answerImageUrl: '/assets/qa/alhambra_a.jpg',
  },
  'q-v5-sub-1795373580371-aiwo-400-4': {
    imageUrl: '/assets/qa/machu_q.jpg',
    answerImageUrl: '/assets/qa/machu_a.jpg',
  },
  'q-v5-sub-1795373580371-aiwo-500-5': {
    imageUrl: '/assets/qa/alula_q.jpg',
    answerImageUrl: '/assets/qa/alula_a.jpg',
  },
  'q-v6-sub-1795373580371-aiwo-100-1': {
    imageUrl: '/assets/qa/pyramids_q.jpg',
    answerImageUrl: '/assets/qa/pyramids_a.jpg',
  },
  'q-v6-sub-1795373580371-aiwo-200-2': {
    imageUrl: '/assets/qa/colosseum_q.jpg',
    answerImageUrl: '/assets/qa/colosseum_a.jpg',
  },
  'q-v6-sub-1795373580371-aiwo-300-3': {
    imageUrl: '/assets/qa/greatwall_q.jpg',
    answerImageUrl: '/assets/qa/greatwall_a.jpg',
  },
  'q-v6-sub-1795373580371-aiwo-400-4': {
    imageUrl: '/assets/qa/liberty_q.jpg',
    answerImageUrl: '/assets/qa/liberty_a.jpg',
  },
  'q-v6-sub-1795373580371-aiwo-500-5': {
    imageUrl: '/assets/qa/angkor_q.jpg',
    answerImageUrl: '/assets/qa/angkor_a.jpg',
  },

  // خمن الدولة (20/20) — unique atmospheric clue photograph + official flag reveal
  'q-avail-sub-1793869557496-rzc6-100-1': {
    imageUrl: '/assets/qa/country_nile_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/eg.png',
  },
  'q-avail-sub-1793869557496-rzc6-100-2': {
    imageUrl: '/assets/qa/country_italy_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/it.png',
  },
  'q-avail-sub-1793869557496-rzc6-200-3': {
    imageUrl: '/assets/qa/country_norway_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/no.png',
  },
  'q-avail-sub-1793869557496-rzc6-200-4': {
    imageUrl: '/assets/qa/country_brazil_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/br.png',
  },
  'q-avail-sub-1793869557496-rzc6-300-5': {
    imageUrl: '/assets/qa/country_nepal_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/np.png',
  },
  'q-avail-sub-1793869557496-rzc6-300-6': {
    imageUrl: '/assets/qa/country_iceland_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/is.png',
  },
  'q-avail-sub-1793869557496-rzc6-400-7': {
    imageUrl: '/assets/qa/country_peru_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/pe.png',
  },
  'q-avail-sub-1793869557496-rzc6-400-8': {
    imageUrl: '/assets/qa/country_singapore_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/sg.png',
  },
  'q-avail-sub-1793869557496-rzc6-500-9': {
    imageUrl: '/assets/qa/country_ethiopia_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/et.png',
  },
  'q-avail-sub-1793869557496-rzc6-500-10': {
    imageUrl: '/assets/qa/country_sanmarino_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/sm.png',
  },
  'q-v5-sub-1793869557496-rzc6-100-1': {
    imageUrl: '/assets/qa/country_japan_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/jp.png',
  },
  'q-v5-sub-1793869557496-rzc6-200-2': {
    imageUrl: '/assets/qa/country_brazil_v5_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/br.png',
  },
  'q-v5-sub-1793869557496-rzc6-300-3': {
    imageUrl: '/assets/qa/country_oman_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/om.png',
  },
  'q-v5-sub-1793869557496-rzc6-400-4': {
    imageUrl: '/assets/qa/country_italy_v5_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/it.png',
  },
  'q-v5-sub-1793869557496-rzc6-500-5': {
    imageUrl: '/assets/qa/country_norway_v5_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/no.png',
  },
  'q-v6-sub-1793869557496-rzc6-100-1': {
    imageUrl: '/assets/qa/country_sweden_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/se.png',
  },
  'q-v6-sub-1793869557496-rzc6-200-2': {
    imageUrl: '/assets/qa/country_switzerland_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/ch.png',
  },
  'q-v6-sub-1793869557496-rzc6-300-3': {
    imageUrl: '/assets/qa/country_indonesia_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/id.png',
  },
  'q-v6-sub-1793869557496-rzc6-400-4': {
    imageUrl: '/assets/qa/country_chile_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/cl.png',
  },
  'q-v6-sub-1793869557496-rzc6-500-5': {
    imageUrl: '/assets/qa/country_andorra_q.jpg',
    answerImageUrl: 'https://flagcdn.com/w640/ad.png',
  },
};
