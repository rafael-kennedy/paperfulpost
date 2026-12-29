from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_field_rect_kind import SignatureFieldRectKind
from ..types import UNSET, Unset
from typing import cast






T = TypeVar("T", bound="SignatureFieldRect")



@_attrs_define
class SignatureFieldRect:
    """ A rectangle in PDF points on the page as displayed: x and y from the lower left corner of its CropBox, after its
    /Rotate. It must lie on the page.

        Attributes:
            page (float | str):
            x (float | str):
            y (float | str):
            width (float | str):
            height (float | str):
            kind (SignatureFieldRectKind | Unset):  Default: SignatureFieldRectKind.SIGN.
            label (str | Unset):
     """

    page: float | str
    x: float | str
    y: float | str
    width: float | str
    height: float | str
    kind: SignatureFieldRectKind | Unset = SignatureFieldRectKind.SIGN
    label: str | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        page: float | str
        page = self.page

        x: float | str
        x = self.x

        y: float | str
        y = self.y

        width: float | str
        width = self.width

        height: float | str
        height = self.height

        kind: str | Unset = UNSET
        if not isinstance(self.kind, Unset):
            kind = self.kind.value


        label = self.label


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "page": page,
            "x": x,
            "y": y,
            "width": width,
            "height": height,
        })
        if kind is not UNSET:
            field_dict["kind"] = kind
        if label is not UNSET:
            field_dict["label"] = label

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        def _parse_page(data: object) -> float | str:
            return cast(float | str, data)

        page = _parse_page(d.pop("page"))


        def _parse_x(data: object) -> float | str:
            return cast(float | str, data)

        x = _parse_x(d.pop("x"))


        def _parse_y(data: object) -> float | str:
            return cast(float | str, data)

        y = _parse_y(d.pop("y"))


        def _parse_width(data: object) -> float | str:
            return cast(float | str, data)

        width = _parse_width(d.pop("width"))


        def _parse_height(data: object) -> float | str:
            return cast(float | str, data)

        height = _parse_height(d.pop("height"))


        _kind = d.pop("kind", UNSET)
        kind: SignatureFieldRectKind | Unset
        if isinstance(_kind,  Unset):
            kind = UNSET
        else:
            kind = SignatureFieldRectKind(_kind)




        label = d.pop("label", UNSET)

        signature_field_rect = cls(
            page=page,
            x=x,
            y=y,
            width=width,
            height=height,
            kind=kind,
            label=label,
        )


        signature_field_rect.additional_properties = d
        return signature_field_rect

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
