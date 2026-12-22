from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from typing import cast






T = TypeVar("T", bound="SignerCoordinates")



@_attrs_define
class SignerCoordinates:
    """ 
        Attributes:
            latitude (float | str): Latitude in decimal degrees. Not stored: checked and discarded until local return boxes
                exist. Does not replace signer.address for mailed delivery. Send only coordinates you already hold; never prompt
                a signer for device location for this field.
            longitude (float | str): Longitude in decimal degrees. Not stored: checked and discarded until local return
                boxes exist. Does not replace signer.address for mailed delivery. Send only coordinates you already hold; never
                prompt a signer for device location for this field.
     """

    latitude: float | str
    longitude: float | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        latitude: float | str
        latitude = self.latitude

        longitude: float | str
        longitude = self.longitude


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "latitude": latitude,
            "longitude": longitude,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        def _parse_latitude(data: object) -> float | str:
            return cast(float | str, data)

        latitude = _parse_latitude(d.pop("latitude"))


        def _parse_longitude(data: object) -> float | str:
            return cast(float | str, data)

        longitude = _parse_longitude(d.pop("longitude"))


        signer_coordinates = cls(
            latitude=latitude,
            longitude=longitude,
        )


        signer_coordinates.additional_properties = d
        return signer_coordinates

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
