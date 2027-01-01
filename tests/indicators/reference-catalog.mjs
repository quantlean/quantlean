/**
 * LEAN's indicator reference cases, one per `Tests/Indicators/<Name>Tests.cs` that compares an indicator with a column of a file
 * in `Tests/TestData`: the constructor arguments of `CreateIndicator()`, `TestFileName`, `TestColumnName` with the default
 * tolerance of `CommonIndicatorTests.Assertion` (1e-3 absolute, relative error below 1), the custom tolerance where the test
 * overrides `Assertion`, and the further columns the test file compares with sub-indicators (`ComparesWithExternalDataUpperBand`).
 * The indicators are constructed and fed from JavaScript through the bridge and must meet the same numbers.
 *
 * An entry: `{ type, args, file, columns: [{ column, select?, tolerance?, scale?, transform?, readyGate?, format? }] }`.
 * Arguments: plain numbers, strings and booleans; `sym('AMZN')` an equity symbol; `en('MovingAverageType', 'Simple')` an enum member.
 * Names: the C# test that is the source, for the reader who compares.
 */
export const sym = (ticker) => ({ $symbol: ticker });
export const en = (type, name) => ({ $enum: type, name });

const col = (column, options = {}) => ({ column, ...options });

export const catalog = [
  // AbsolutePriceOscillatorTests
  { type: 'AbsolutePriceOscillator', args: [5, 10], file: 'spy_apo.txt', columns: [col('APO_5_10')] },
  // AccelerationBandsTests
  { type: 'AccelerationBands', args: [20, 4], file: 'spy_acceleration_bands_20_4.txt', columns: [col('MiddleBand'), col('LowerBand', { select: 'lowerBand' }), col('UpperBand', { select: 'upperBand' })] },
  // AccumulationDistributionOscillatorTests
  { type: 'AccumulationDistributionOscillator', args: [3, 10], file: 'spy_ad_osc.txt', columns: [col('AdOsc_3_10')] },
  // AccumulationDistributionTests
  { type: 'AccumulationDistribution', args: ['AD'], file: 'spy_ad.txt', columns: [col('AD')] },
  // AdvanceDeclineDifferenceTests, AdvanceDeclineRatioTests, AdvanceDeclineRatioVolumeTests, ArmsIndexTests: three stocks tracked
  { type: 'AdvanceDeclineDifference', args: ['test_name'], file: 'arms_data.txt', track: ['AAPL', 'IBM', 'GOOG'], columns: [col('A/D Difference')] },
  { type: 'AdvanceDeclineRatio', args: ['test_name'], file: 'arms_data.txt', track: ['AAPL', 'IBM', 'GOOG'], columns: [col('A/D Ratio')] },
  { type: 'AdvanceDeclineVolumeRatio', args: ['test_name'], file: 'arms_data.txt', track: ['AAPL', 'IBM', 'GOOG'], columns: [col('A/D Volume Ratio')] },
  { type: 'ArmsIndex', args: ['test_name'], file: 'arms_data.txt', track: ['AAPL', 'IBM', 'GOOG'], columns: [col('TRIN')] },
  // AlphaIndicatorTests
  { type: 'Alpha', args: ['testAlphaIndicator', sym('AMZN'), sym('SPX'), 5], file: 'alpha_indicator_datatest.csv', columns: [col('Alpha')] },
  // ArnaudLegouxMovingAverageTests
  { type: 'ArnaudLegouxMovingAverage', args: [9, 6], file: 'spy_alma.txt', columns: [col('ALMA')] },
  // AroonOscillatorTests
  { type: 'AroonOscillator', args: [14, 14], file: 'spy_aroon_oscillator.txt', columns: [col('Aroon Oscillator 14')] },
  // AugenPriceSpikeTests
  { type: 'AugenPriceSpike', args: [20], file: 'spy_aps.txt', columns: [col('APS', { tolerance: 1 })] },
  // AutoregressiveIntegratedMovingAverageTests (a tolerance of 10: the fit is not the reference's)
  { type: 'AutoRegressiveIntegratedMovingAverage', args: ['ARIMA', 1, 0, 1, 50], file: 'spy_arima.csv', columns: [col('ARIMA', { tolerance: 10 })] },
  // AverageDirectionalIndexTests
  { type: 'AverageDirectionalIndex', args: [14], file: 'spy_with_adx.txt', columns: [col('ADX 14'), col('+DI14', { select: 'positiveDirectionalIndex', tolerance: 1e-4 }), col('-DI14', { select: 'negativeDirectionalIndex', tolerance: 1e-4 })] },
  // AverageDirectionalMovementIndexRatingTests
  { type: 'AverageDirectionalMovementIndexRating', args: [14], file: 'spy_with_adx.txt', columns: [col('ADXR 14', { tolerance: 1 })] },
  // AverageRangeTests
  { type: 'AverageRange', args: [20], file: 'spy_adr.csv', columns: [col('adr')] },
  // AverageTrueRangeTests: Wilder's smoothing (the default) and a simple average
  { type: 'AverageTrueRange', args: [14], file: 'spy_atr_wilder.txt', columns: [col('Average True Range 14')] },
  { type: 'AverageTrueRange', args: [14, en('MovingAverageType', 'Simple')], file: 'spy_atr.txt', columns: [col('Average True Range 14')] },
  // AwesomeOscillatorTests
  { type: 'AwesomeOscillator', args: [5, 34], file: 'spy_ao.txt', columns: [col('AO')] },
  // BalanceOfPowerTests
  { type: 'BalanceOfPower', args: [], file: 'spy_bop.txt', columns: [col('BOP')] },
  // BetaIndicatorTests
  { type: 'Beta', args: ['testBetaIndicator', sym('AMZN'), sym('SPX'), 5], file: 'bi_datatest.csv', columns: [col('Beta')] },
  // BollingerBandsTests
  { type: 'BollingerBands', args: [20, 2], file: 'spy_bollinger_bands.txt', columns: [col('Bollinger Bands® 20 2 Bottom', { select: 'lowerBand' }), col('Moving Average 20', { select: 'middleBand' }), col('Bollinger Bands® 20 2 Top', { select: 'upperBand' }), col('BandWidth', { select: 'bandWidth' }), col('%B', { select: 'percentB' })] },
  // ChaikinMoneyFlowTests
  { type: 'ChaikinMoneyFlow', args: ['CMF', 20], file: 'spy_cmf.txt', columns: [col('CMF_20')] },
  // ChaikinOscillatorTests (the accumulation/distribution oscillator's data)
  { type: 'ChaikinOscillator', args: [3, 10], file: 'spy_ad_osc.txt', columns: [col('AdOsc_3_10')] },
  // ChandeKrollStopTests
  { type: 'ChandeKrollStop', args: [5, 2, 3], file: 'spy_with_ChandeKrollStop.csv', columns: [col('short_stop', { select: 'shortStop', tolerance: 1e-6 }), col('long_stop', { select: 'longStop', tolerance: 1e-6 })] },
  // ChandeMomentumOscillatorTests
  { type: 'ChandeMomentumOscillator', args: [5], file: 'spy_cmo.txt', columns: [col('CMO_5')] },
  // ChoppinessIndexTests
  { type: 'ChoppinessIndex', args: [14], file: 'spy_with_chop.csv', columns: [col('CHOP14')] },
  // CommodityChannelIndexTests
  { type: 'CommodityChannelIndex', args: [14], file: 'spy_with_cci.txt', columns: [col('Commodity Channel Index (CCI) 14', { tolerance: 1e-2 })] },
  // ConnorsRelativeStrengthIndexTests
  { type: 'ConnorsRelativeStrengthIndex', args: [3, 2, 100], file: 'spy_crsi.csv', columns: [col('crsi')] },
  // CoppockCurveTests
  { type: 'CoppockCurve', args: [], file: 'spy_coppock_curve.csv', columns: [col('CoppockCurve')] },
  // CorrelationPearsonTests, CorrelationSpearmanTests
  { type: 'Correlation', args: ['testCorrelationIndicator', sym('SPY'), sym('QQQ'), 252, en('CorrelationType', 'Pearson')], file: 'spy_qqq_corr.csv', columns: [col('Correlation_Pearson')] },
  { type: 'Correlation', args: ['testCorrelationIndicator', sym('SPY'), sym('QQQ'), 252, en('CorrelationType', 'Spearman')], file: 'spy_qqq_corr.csv', columns: [col('Correlation_Spearman')] },
  // CovarianceTests
  { type: 'Covariance', args: ['testCovarianceIndicator', sym('SPY'), sym('QQQ'), 252], file: 'spy_qqq_cov.csv', columns: [col('Covariance')] },
  // DeMarkerIndicatorTests
  { type: 'DeMarkerIndicator', args: ['DEM', 14], file: 'eurusd60_dem.txt', columns: [col('DeM')] },
  // DerivativeOscillatorIndicatorTests
  { type: 'DerivativeOscillator', args: ['D014', 14, 5, 3, 9], file: 'spy_do.csv', columns: [col('DO', { tolerance: 1e-9 })] },
  // DetrendedPriceOscillatorTests
  { type: 'DetrendedPriceOscillator', args: [21], file: 'spy_dpo.csv', columns: [col('DPO')] },
  // DonchianChannelTests
  { type: 'DonchianChannel', args: [50], file: 'spy_with_don50.txt', columns: [col('Donchian Channels 50 Mean'), col('Donchian Channels 50 Top', { select: 'upperBand' }), col('Donchian Channels 50 Bottom', { select: 'lowerBand' })] },
  // DoubleExponentialMovingAverageTests
  { type: 'DoubleExponentialMovingAverage', args: [5], file: 'spy_dema.txt', columns: [col('DEMA_5')] },
  // EaseOfMovementValueTests
  { type: 'EaseOfMovementValue', args: [], file: 'spy_emv.txt', columns: [col('EMV', { tolerance: 1 })] },
  // ExponentialMovingAverageTests
  { type: 'ExponentialMovingAverage', args: [14], file: 'spy_ema.csv', columns: [col('EMA14')] },
  // FisherTransformTests
  { type: 'FisherTransform', args: [10], file: 'spy_with_fisher.txt', columns: [col('Fisher Transform 10')] },
  // ForceIndexTests
  { type: 'ForceIndex', args: [20], file: 'spy_with_ForceIndex.csv', columns: [col('ForceIndex20')] },
  // FractalAdaptiveMovingAverageTests
  { type: 'FractalAdaptiveMovingAverage', args: [16], file: 'frama.txt', columns: [col('Filt', { tolerance: 0.006 })] },
  // HeikinAshiTests
  { type: 'HeikinAshi', args: [], file: 'spy_heikin_ashi.txt', columns: [col('HA_Open', { select: 'open' }), col('HA_High', { select: 'high' }), col('HA_Low', { select: 'low' }), col('HA_Close', { select: 'close' }), col('Volume', { select: 'volume' })] },
  // HilbertTransformTests
  { type: 'HilbertTransform', args: [], file: 'spy_with_hilbert.csv', columns: [col('Close'), col('InPhase', { select: 'inPhase' }), col('Quadrature', { select: 'quadrature' })] },
  // HullMovingAverageTests
  { type: 'HullMovingAverage', args: [16], file: 'spy_hma.txt', columns: [col('HMA_16')] },
  // HurstExponentTests
  { type: 'HurstExponent', args: ['HE', 252, 20], file: 'spy_hurst_exponent.csv', columns: [col('hurst_exponent')] },
  // IchimokuKinkoHyoTests
  { type: 'IchimokuKinkoHyo', args: [], file: 'spy_with_ichimoku.csv', columns: [
    col('Tenkan', { select: 'tenkan' }), col('TenkanMaximum', { select: 'tenkanMaximum' }), col('TenkanMinimum', { select: 'tenkanMinimum' }),
    col('KijunMaximum', { select: 'kijunMaximum' }), col('KijunMinimum', { select: 'kijunMinimum' }), col('Kijun', { select: 'kijun' }),
    col('DelayedTenkanSenkouA', { select: 'delayedTenkanSenkouA' }), col('DelayedKijunSenkouA', { select: 'delayedKijunSenkouA' }), col('Senkou A', { select: 'senkouA' }),
    col('SenkouBMaximum', { select: 'senkouBMaximum' }), col('SenkouBMinimum', { select: 'senkouBMinimum' }),
    col('DelayedMaximumSenkouB', { select: 'delayedMaximumSenkouB' }), col('DelayedMinimumSenkouB', { select: 'delayedMinimumSenkouB' }),
  ] },
  // InternalBarStrengthTests
  { type: 'InternalBarStrength', args: ['IBS'], file: 'spy_with_ibs.csv', columns: [col('IBS')] },
  // KaufmanAdaptiveMovingAverageTests
  { type: 'KaufmanAdaptiveMovingAverage', args: [5], file: 'spy_kama.txt', columns: [col('KAMA_5')] },
  // KaufmanEfficiencyRatioTests
  { type: 'KaufmanEfficiencyRatio', args: [10], file: 'spy_ker.txt', columns: [col('KER')] },
  // KeltnerChannelsTests
  { type: 'KeltnerChannels', args: [20, 1.5], file: 'spy_with_keltner.csv', columns: [col('Middle Band'), col('Keltner Channels 20 Top', { select: 'upperBand' }), col('Keltner Channels 20 Bottom', { select: 'lowerBand' })] },
  // KlingerVolumeOscillatorTests
  { type: 'KlingerVolumeOscillator', args: [5, 10], file: 'spy_with_kvo.csv', columns: [col('KVO5_10')] },
  // KnowSureThingTests
  { type: 'KnowSureThing', args: [5, 5, 10, 5, 15, 5, 25, 10, 9, en('MovingAverageType', 'Simple')], file: 'spy_with_kst.csv', columns: [col('kst'), col('signal', { select: 'signalLine' })] },
  // LeastSquaresMovingAverageWithReferenceTests
  { type: 'LeastSquaresMovingAverageWithReference', args: ['testLSMAWithReferenceIndicator', sym('AMZN'), sym('SPX'), 5], file: 'bi_datatest.csv', columns: [col('LSMAWithReference')] },
  // LinearWeightedMovingAverageTests
  { type: 'LinearWeightedMovingAverage', args: [6], file: 'spx_lwma.csv', columns: [col('LWMA')] },
  // LogReturnTests
  { type: 'LogReturn', args: [14], file: 'spy_logr14.txt', columns: [col('LOGR14')] },
  // MassIndexTests
  { type: 'MassIndex', args: [], file: 'spy_mass_index_25.txt', columns: [col('MassIndex')] },
  // MaximumTests, MinimumTests
  { type: 'Maximum', args: [5], file: 'spy_max.txt', columns: [col('MAX_5')] },
  { type: 'Minimum', args: [5], file: 'spy_min.txt', columns: [col('MIN_5')] },
  // McGinleyDynamicTests
  { type: 'McGinleyDynamic', args: [14], file: 'spy_with_McGinleyDynamic.csv', columns: [col('McGinleyDynamic14')] },
  // MesaAdaptiveMovingAverageTests
  { type: 'MesaAdaptiveMovingAverage', args: ['MAMA'], file: 'spy_mama.csv', columns: [col('mama')] },
  // MidPointTests, MidPriceTests
  { type: 'MidPoint', args: [5], file: 'spy_midpoint.txt', columns: [col('MIDPOINT_5')] },
  { type: 'MidPrice', args: [5], file: 'spy_midprice.txt', columns: [col('MIDPRICE_5')] },
  // MomentumPercentTests, RateOfChangePercentTests, RateOfChangeTests (a ratio, compared times 100 with the percent column)
  { type: 'MomentumPercent', args: [50], file: 'spy_with_rocp50.txt', columns: [col('Rate of Change % 50')] },
  { type: 'RateOfChangePercent', args: [50], file: 'spy_with_rocp50.txt', columns: [col('Rate of Change % 50')] },
  { type: 'RateOfChange', args: [50], file: 'spy_with_rocp50.txt', columns: [col('Rate of Change % 50', { scale: 100, tolerance: 1e-3 })] },
  // MoneyFlowIndexTests
  { type: 'MoneyFlowIndex', args: [20], file: 'spy_mfi.txt', columns: [col('Money Flow Index 20')] },
  // MovingAverageConvergenceDivergenceTests
  { type: 'MovingAverageConvergenceDivergence', args: [12, 26, 9], file: 'spy_with_macd.txt', columns: [col('MACD'), col('Signal', { select: 'signal' }), col('Histogram', { select: 'histogram' })] },
  // NormalizedAverageTrueRangeTests
  { type: 'NormalizedAverageTrueRange', args: [5], file: 'spy_natr.txt', columns: [col('NATR_5')] },
  // OnBalanceVolumeTests: compared as "0.##E-00" strings, three significant digits
  { type: 'OnBalanceVolume', args: [], file: 'spy_with_obv.txt', columns: [col('OBV', { format: 'e2' })] },
  // ParabolicStopAndReverseExtendedTests: the defaults and four parameter sets
  { type: 'ParabolicStopAndReverseExtended', args: [], file: 'spy_sarext.txt', columns: [col('SAREXT')] },
  { type: 'ParabolicStopAndReverseExtended', args: [0, 0, 0.03, 0.02, 0.4, 0.02, 0.01, 0.3], file: 'spy_sarext.txt', columns: [col('SAREXT_PARAM1', { tolerance: 1e-4 })] },
  { type: 'ParabolicStopAndReverseExtended', args: [100, 0, 0.03, 0.02, 0.4, 0.02, 0.01, 0.3], file: 'spy_sarext.txt', columns: [col('SAREXT_PARAM2', { tolerance: 1e-4 })] },
  { type: 'ParabolicStopAndReverseExtended', args: [-95, 0, 0.03, 0.02, 0.4, 0.02, 0.01, 0.3], file: 'spy_sarext.txt', columns: [col('SAREXT_PARAM3', { tolerance: 1e-4 })] },
  { type: 'ParabolicStopAndReverseExtended', args: [100, 0.02, 0.03, 0.02, 0.4, 0.02, 0.01, 0.3], file: 'spy_sarext.txt', columns: [col('SAREXT_PARAM4', { tolerance: 1e-4 })] },
  // ParabolicStopAndReverseTests
  { type: 'ParabolicStopAndReverse', args: [], file: 'spy_sarext.txt', columns: [col('SAR')] },
  // PercentagePriceOscillatorTests
  { type: 'PercentagePriceOscillator', args: [5, 10], file: 'spy_ppo.txt', columns: [col('PPO_5_10')] },
  // PivotPointsHighLowTests
  { type: 'PivotPointsHighLow', args: [10], file: 'spy_pivot_pnt_hl.txt', columns: [col('PPHL')] },
  // PremierStochasticOscillatorTests
  { type: 'PremierStochasticOscillator', args: ['PSO', 8, 5], file: 'spy_pso.csv', columns: [col('pso')] },
  // RateOfChangeRatioTests
  { type: 'RateOfChangeRatio', args: [5], file: 'spy_rocr.txt', columns: [col('ROCR_5')] },
  // RelativeDailyVolumeTests
  { type: 'RelativeDailyVolume', args: [2], file: 'spy_rdv.txt', columns: [col('RDV', { tolerance: 0.001 })] },
  // RelativeMovingAverageTests
  { type: 'RelativeMovingAverage', args: [5], file: 'spy_with_rma.csv', columns: [col('RMA5', { tolerance: 1e-2 })] },
  // RelativeStrengthIndexTests: Wilder's smoothing (the default) and a simple average
  { type: 'RelativeStrengthIndex', args: [14], file: 'spy_with_indicators.txt', columns: [col('RSI 14 Wilder')] },
  { type: 'RelativeStrengthIndex', args: [14, en('MovingAverageType', 'Simple')], file: 'spy_with_indicators.txt', columns: [col('RSI 14')] },
  // RelativeVigorIndexTests
  { type: 'RelativeVigorIndex', args: ['RVI', 10], file: 'spy_rvi.txt', columns: [col('RVI'), col('RVI_S', { select: 'signal', tolerance: 0.06 })] },
  // RogersSatchellVolatilityTests
  { type: 'RogersSatchellVolatility', args: [9], file: 'spy_with_rsv.csv', columns: [col('RSV9')] },
  // SchaffTrendCycleTests
  { type: 'SchaffTrendCycle', args: [], file: 'spy_stc.txt', columns: [col('STC', { tolerance: 1 })] },
  // SharpeRatioTests
  { type: 'SharpeRatio', args: ['SR', 10], file: 'spy_sr.txt', columns: [col('SR_10')] },
  // SimpleMovingAverageTests
  { type: 'SimpleMovingAverage', args: [14], file: 'spy_with_indicators.txt', columns: [col('SMA14', { tolerance: 1e-2 })] },
  // SmoothedOnBalanceVolumeTests
  { type: 'SmoothedOnBalanceVolume', args: [20], file: 'spy_with_sobv.csv', columns: [col('SOBV20')] },
  // SortinoRatioTests: a zero and a 1% minimum acceptable return
  { type: 'SortinoRatio', args: ['SORTINO', 15], file: 'spy_sortino.csv', columns: [col('sortino_rf_0_period_15')] },
  { type: 'SortinoRatio', args: ['SORTINO', 15, 0.01], file: 'spy_sortino.csv', columns: [col('sortino_rf_0.01_period_15')] },
  // SqueezeMomentumTests
  { type: 'SqueezeMomentum', args: ['SM', 20, 2, 20, 1.5], file: 'spy_sm.csv', columns: [col('squeeze on')] },
  // StandardDeviationTests (the file holds the variance), VarianceTests
  { type: 'StandardDeviation', args: [10], file: 'spy_var.txt', columns: [col('Var', { transform: 'sqrt', tolerance: 1e-6 })] },
  { type: 'Variance', args: [10], file: 'spy_var.txt', columns: [col('Var')] },
  // StochasticRelativeStrengthIndexTests
  { type: 'StochasticRelativeStrengthIndex', args: [14, 14, 3, 3], file: 'spy_with_StochRSI.csv', columns: [col('k', { select: 'k' }), col('d', { select: 'd' })] },
  // StochasticTests
  { type: 'Stochastic', args: [12, 3, 5], file: 'spy_with_stoch12k3.txt', columns: [col('%D 5', { select: 'stochD' }), col('Stochastics 12 %K 3', { select: 'stochK' })] },
  // SuperTrendTests
  { type: 'SuperTrend', args: [10, 3], file: 'dwac_supertrend.txt', columns: [col('Super', { tolerance: 0.05 })] },
  // SwissArmyKnifeTests: one tool per case
  { type: 'SwissArmyKnife', args: [20, 0.1, en('SwissArmyKnifeTool', 'Gauss')], file: 'spy_swiss.txt', columns: [col('Gauss', { tolerance: 0.01 })] },
  { type: 'SwissArmyKnife', args: [20, 0.1, en('SwissArmyKnifeTool', 'BandPass')], file: 'spy_swiss.txt', columns: [col('BP', { tolerance: 0.043 })] },
  { type: 'SwissArmyKnife', args: [20, 0.1, en('SwissArmyKnifeTool', 'TwoPoleHighPass')], file: 'spy_swiss.txt', columns: [col('2PHP', { tolerance: 0.01 })] },
  { type: 'SwissArmyKnife', args: [20, 0.1, en('SwissArmyKnifeTool', 'HighPass')], file: 'spy_swiss.txt', columns: [col('HP', { tolerance: 0.01 })] },
  { type: 'SwissArmyKnife', args: [20, 0.1, en('SwissArmyKnifeTool', 'Butter')], file: 'spy_swiss.txt', columns: [col('Butter', { tolerance: 0.01 })] },
  // T3MovingAverageTests
  { type: 'T3MovingAverage', args: [5], file: 'spy_t3.txt', columns: [col('T3_5', { tolerance: 2e-2 })] },
  // TargetDownsideDeviationTests
  { type: 'TargetDownsideDeviation', args: [3], file: 'spy_tdd.csv', columns: [col('tdd', { tolerance: 1e-6 })] },
  // TimeProfileTests, VolumeProfileTests: POCPrice and VA within 0.01, POCVolume, PH, PL, VAH and VAL exact, as the C# tests compare them
  { type: 'TimeProfile', args: [3], file: 'tp_datatest.csv', columns: [col('POCPrice', { tolerance: 0.01 }), col('POCVolume', { select: 'POCVolume', tolerance: 0 }), col('PH', { select: 'profileHigh', tolerance: 0 }), col('PL', { select: 'profileLow', tolerance: 0 }), col('VA', { select: 'valueAreaVolume', tolerance: 0.01 }), col('VAH', { select: 'valueAreaHigh', tolerance: 0 }), col('VAL', { select: 'valueAreaLow', tolerance: 0 })] },
  { type: 'VolumeProfile', args: [3], file: 'vp_datatest.csv', columns: [col('POCPrice', { tolerance: 0.01 }), col('POCVolume', { select: 'POCVolume', tolerance: 0 }), col('PH', { select: 'profileHigh', tolerance: 0 }), col('PL', { select: 'profileLow', tolerance: 0 }), col('VA', { select: 'valueAreaVolume', tolerance: 0.01 }), col('VAH', { select: 'valueAreaHigh', tolerance: 0 }), col('VAL', { select: 'valueAreaLow', tolerance: 0 })] },
  // TimeSeriesForecastTests
  { type: 'TimeSeriesForecast', args: [5], file: 'spy_tsf.csv', columns: [col('tsf')] },
  // TomDemarkSequentialTests
  { type: 'TomDemarkSequential', args: ['ABC'], file: 'td_sequential_test_data.csv', columns: [col('TDS')] },
  // TriangularMovingAverageTests: periods 5 and 6
  { type: 'TriangularMovingAverage', args: [5], file: 'spy_trima.txt', columns: [col('TRIMA_5')] },
  { type: 'TriangularMovingAverage', args: [6], file: 'spy_trima.txt', columns: [col('TRIMA_6')] },
  // TripleExponentialMovingAverageTests
  { type: 'TripleExponentialMovingAverage', args: [5], file: 'spy_tema.txt', columns: [col('TEMA_5')] },
  // TrixTests
  { type: 'Trix', args: [5], file: 'spy_trix.txt', columns: [col('TRIX_5')] },
  // TrueRangeTests
  { type: 'TrueRange', args: [], file: 'spy_tr.txt', columns: [col('TR')] },
  // TrueStrengthIndexTests (the signal line is compared once it is ready itself)
  { type: 'TrueStrengthIndex', args: [], file: 'spy_tsi.csv', columns: [col('TSI_25_13'), col('Signal_7', { select: 'signal', tolerance: 1e-4, readyGate: true })] },
  // UltimateOscillatorTests
  { type: 'UltimateOscillator', args: [7, 14, 28], file: 'spy_ultosc.txt', columns: [col('ULTOSC_7_14_28')] },
  // ValueAtRiskTests: three confidence levels over 252 trading days
  { type: 'ValueAtRisk', args: [252, 0.99], file: 'spy_valueatrisk.csv', columns: [col('VaR_99', { tolerance: 1e-3 })] },
  { type: 'ValueAtRisk', args: [252, 0.95], file: 'spy_valueatrisk.csv', columns: [col('VaR_95', { tolerance: 1e-3 })] },
  { type: 'ValueAtRisk', args: [252, 0.9], file: 'spy_valueatrisk.csv', columns: [col('VaR_90', { tolerance: 1e-3 })] },
  // VariableIndexDynamicAverageTests
  { type: 'VariableIndexDynamicAverage', args: [9], file: 'spy_vidya.txt', columns: [col('VIDYA_9')] },
  // VolumeWeightedAveragePriceIndicatorTests
  { type: 'VolumeWeightedAveragePriceIndicator', args: [50], file: 'spy_with_vwap.txt', columns: [col('Moving VWAP 50')] },
  // VolumeWeightedMovingAverageTests
  { type: 'VolumeWeightedMovingAverage', args: ['VWMA', 20], file: 'spy_with_vwma.csv', columns: [col('VWMA20')] },
  // VortexTests
  { type: 'Vortex', args: [14], file: 'spy_with_vtx.csv', columns: [col('plus_vtx', { select: 'plusVortex', tolerance: 1e-4 }), col('minus_vtx', { select: 'minusVortex', tolerance: 1e-4 })] },
  // WaveTrendOscillatorTests
  { type: 'WaveTrendOscillator', args: [10, 21, 4], file: 'spy_wto.csv', columns: [col('WT1', { tolerance: 1e-4 }), col('WT2', { select: 'signal', tolerance: 1e-4 })] },
  // WilderAccumulativeSwingIndexTests, WilderSwingIndexTests
  { type: 'WilderAccumulativeSwingIndex', args: [8], file: 'spy_asi.csv', columns: [col('ASI')] },
  { type: 'WilderSwingIndex', args: [8], file: 'spy_si.csv', columns: [col('SI')] },
  // WilliamsPercentRTests
  { type: 'WilliamsPercentR', args: [14], file: 'spy_with_williamsR14.txt', columns: [col('Williams %R 14')] },
  // WindowIdentityTests
  { type: 'WindowIdentity', args: [14], file: 'spy_with_indicators.txt', columns: [col('Close', { tolerance: 1e-2 })] },
  // ZeroLagExponentialMovingAverageTests
  { type: 'ZeroLagExponentialMovingAverage', args: [5], file: 'spy_with_zlema.csv', columns: [col('ZLEMA5')] },
  // ZigZagTests
  { type: 'ZigZag', args: ['ZigZag', 0.05, 10], file: 'spy_zigzag.csv', columns: [col('zigzag')] },
];

/**
 * Indicators whose LEAN tests compare no column of a test file, or compare it through means a strategy does not have: they are
 * covered by the contract sweep (every type) and by the hand-written cases of primitives.test.mjs where LEAN has inline numbers.
 */
export const notInCatalog = {
  McClellanOscillator: 'fed through a test-only subclass (TestUpdate of the advance/decline difference) in McClellanOscillatorTests',
  McClellanSummationIndex: 'fed through a test-only subclass in McClellanSummationIndexTests',
  NewHighsNewLows: 'NewHighsNewLowsTestsBase drives it with hand-made bars (primitives.test.mjs)',
  NewHighsNewLowsVolume: 'NewHighsNewLowsTestsBase drives it with hand-made bars (primitives.test.mjs)',
  LeastSquaresMovingAverage: 'inline price and expectation arrays (primitives.test.mjs)',
  RegressionChannel: 'inline arrays of LeastSquaresMovingAverageTests (primitives.test.mjs)',
  Delta: 'option chain reference files of OptionBaseIndicatorTests; the Greeks are exercised in primitives.test.mjs and by OptionGreeksWorkbench',
  Gamma: 'see Delta', Theta: 'see Delta', Vega: 'see Delta', Rho: 'see Delta', ImpliedVolatility: 'see Delta',
};
