import Foundation

/// Sizes a cutout inside a closet tile so every piece reads with about the
/// same presence: a wide pair of shoes and a long coat cover a similar area,
/// instead of one filling the tile's height and the other only its width.
public enum TileFit {
    /// Share of the tile a piece covers, before the tile's edges cap it.
    public static let coverage = 0.5

    public static func size(aspectRatio: Double, width: Double, height: Double) -> (width: Double, height: Double) {
        let ratio = aspectRatio.isFinite && aspectRatio > 0 ? aspectRatio : 1
        let area = coverage * width * height
        var fitted = ((area * ratio).squareRoot(), (area / ratio).squareRoot())
        if fitted.0 > width { fitted = (width, width / ratio) }
        if fitted.1 > height { fitted = (height * ratio, height) }
        return fitted
    }
}
